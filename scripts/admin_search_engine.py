#!/usr/bin/env python3
"""Local models for the administrator's request search (admin-search-lib.php). Nothing leaves this machine.

  embed   multilingual sentence embeddings (intfloat/multilingual-e5-small, MIT, 384 dimensions, ONNX on CPU)
  rerank  a multilingual cross-encoder (BAAI/bge-reranker-v2-m3, int8, Apache-2.0) that reads the query next to each candidate

One JSON object per line in, one per line out:
  {"op": "ping"}                                             -> {"ok": true, "embed": bool, "rerank": bool}
  {"op": "embed", "kind": "query"|"passage", "texts": [..]}   -> {"ok": true, "vectors": [[..], ..]}   (unit length)
  {"op": "rerank", "query": "..", "docs": [..]}               -> {"ok": true, "scores": [..]}

Two ways to run it:
  admin_search_engine.py serve <socket>   a small daemon on a UNIX socket (0600). It loads both models FIRST and only then opens
                                          the socket (a socket that exists is a daemon that answers at once: PHP never waits for
                                          a model to load), answers one request at a time and exits after IDLE seconds without
                                          requests, so the models only take memory while the administrator is searching.
  admin_search_engine.py once             the same protocol on stdin/stdout for one request (tests, evaluation).
  admin_search_engine.py generate         ONE answer from the local language model (LiquidAI/LFM2-1.2B-RAG, GGUF Q4, a 1.2B
                                          model trained to answer from given documents; LFM Open License v1.0; CPU, llama.cpp): {"messages": [...], "max_tokens": n} on stdin,
                                          {"ok": true, "content": "..", "model": ".."} on stdout. Its own process on purpose: the model
                                          needs about 800 MB while it writes, and all of it is returned when the process ends.

Models are read from ADMIN_SEARCH_MODELS (default /opt/rag-models), downloaded when the image is built. With HF_HUB_OFFLINE=1
(the daemon's default) nothing is fetched at run time: a missing model simply reports as unavailable and the search goes on without it.
"""
import json
import os
import socket
import sys
import time

MODELS = os.environ.get("ADMIN_SEARCH_MODELS", "/opt/rag-models")
EMBED_MODEL = "intfloat/multilingual-e5-small"
RERANK_MODEL = "BAAI/bge-reranker-v2-m3-int8"
LLM_REPO = os.environ.get("ADMIN_SEARCH_LLM_REPO", "LiquidAI/LFM2-1.2B-RAG-GGUF")
LLM_FILE = os.environ.get("ADMIN_SEARCH_LLM_FILE", "LFM2-1.2B-RAG-Q4_K_M.gguf")
IDLE = int(os.environ.get("ADMIN_SEARCH_IDLE", "120"))   # 2 min: the models (~2 GB) are freed soon after the last search; reloading takes ~5 s
MAX_TEXTS, MAX_CHARS, MAX_LINE = 256, 2000, 4 * 1024 * 1024

_embedder = None
_reranker = None
_failed = set()


def embedder():
    global _embedder
    if _embedder is None and "embed" not in _failed:
        try:
            from fastembed import TextEmbedding
            from fastembed.common.model_description import ModelSource, PoolingType
            try:
                TextEmbedding.add_custom_model(model=EMBED_MODEL, pooling=PoolingType.MEAN, normalization=True,
                                               sources=ModelSource(hf=EMBED_MODEL), dim=384, model_file="onnx/model.onnx")
            except Exception:   # noqa: BLE001 - already registered in this process
                pass
            _embedder = TextEmbedding(EMBED_MODEL, cache_dir=MODELS, threads=int(os.environ.get("ADMIN_SEARCH_THREADS", "2")))
        except Exception as error:   # noqa: BLE001
            _failed.add("embed")
            sys.stderr.write(f"[admin-search] embeddings unavailable: {error!r}\n")
    return _embedder


def reranker():
    global _reranker
    if _reranker is None and "rerank" not in _failed:
        try:
            from fastembed.rerank.cross_encoder import TextCrossEncoder
            _reranker = TextCrossEncoder(RERANK_MODEL, cache_dir=MODELS, threads=int(os.environ.get("ADMIN_SEARCH_THREADS", "2")))
        except Exception as error:   # noqa: BLE001
            _failed.add("rerank")
            sys.stderr.write(f"[admin-search] reranker unavailable: {error!r}\n")
    return _reranker


def clean(texts):
    if not isinstance(texts, list) or len(texts) > MAX_TEXTS:
        raise ValueError("texts")
    return [str(t)[:MAX_CHARS] for t in texts]


def handle(request):
    op = request.get("op")
    if op == "ping":
        return {"ok": True, "embed": embedder() is not None, "rerank": reranker() is not None, "models": {"embed": EMBED_MODEL, "rerank": RERANK_MODEL}}
    if op == "embed":
        model = embedder()
        if model is None:
            return {"ok": False, "error": "embed_unavailable"}
        # e5 models are trained with these two prefixes: a question and the text that answers it live in the same space
        prefix = "query: " if request.get("kind") == "query" else "passage: "
        vectors = [[round(float(x), 5) for x in v] for v in model.embed([prefix + t for t in clean(request.get("texts"))])]
        return {"ok": True, "vectors": vectors}
    if op == "rerank":
        model = reranker()
        if model is None:
            return {"ok": False, "error": "rerank_unavailable"}
        docs = clean(request.get("docs"))
        scores = [round(float(s), 4) for s in model.rerank(str(request.get("query", ""))[:500], docs)] if docs else []
        return {"ok": True, "scores": scores}
    return {"ok": False, "error": "op"}


def answer(line):
    try:
        return json.dumps(handle(json.loads(line)), separators=(",", ":"))
    except Exception as error:   # noqa: BLE001 - one bad request must not stop the daemon
        return json.dumps({"ok": False, "error": "bad_request", "detail": repr(error)[:200]})


def serve(path):
    embedder()
    if os.environ.get("ADMIN_SEARCH_RERANK", "1") != "0":
        reranker()
    else:
        _failed.add("rerank")
    try:
        os.unlink(path)
    except FileNotFoundError:
        pass
    old = os.umask(0o177)
    server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    try:
        server.bind(path)
    finally:
        os.umask(old)
    server.listen(4)
    server.settimeout(5)
    last = time.time()
    while time.time() - last < IDLE:
        try:
            conn, _ = server.accept()
        except socket.timeout:
            continue
        with conn:
            conn.settimeout(120)
            try:
                data = b""
                while not data.endswith(b"\n") and len(data) < MAX_LINE:
                    chunk = conn.recv(65536)
                    if not chunk:
                        break
                    data += chunk
                if data:
                    conn.sendall(answer(data.decode("utf-8", "replace")).encode("utf-8") + b"\n")
            except OSError:
                pass
        last = time.time()
    server.close()
    try:
        os.unlink(path)
    except OSError:
        pass


def llm_path(download=False):
    """The GGUF file inside ADMIN_SEARCH_MODELS (an absolute ADMIN_SEARCH_LLM_FILE is used as it is)."""
    if os.path.isabs(LLM_FILE):
        return LLM_FILE if os.path.isfile(LLM_FILE) else None
    try:
        from huggingface_hub import hf_hub_download
        return hf_hub_download(LLM_REPO, LLM_FILE, cache_dir=MODELS, local_files_only=not download)
    except Exception as error:   # noqa: BLE001
        sys.stderr.write(f"[admin-search] language model unavailable: {error!r}\n")
        return None


def generate(request):
    path = llm_path()
    if path is None:
        return {"ok": False, "error": "llm_unavailable"}
    messages = [{"role": str(m.get("role", "user"))[:16], "content": str(m.get("content", ""))[:12000]} for m in request.get("messages", [])][:4]
    from llama_cpp import Llama
    # use_mmap=False: the weights are read once into memory. Mapping the file as well kept a second copy resident (measured:
    # 1450 MB mapped against 800 MB read) and this process ends after one answer anyway.
    model = Llama(model_path=path, n_ctx=2048, n_batch=64, use_mmap=False, n_threads=int(os.environ.get("ADMIN_SEARCH_THREADS", "2")), verbose=False)
    out = model.create_chat_completion(messages=messages, temperature=0.0, repeat_penalty=1.05, max_tokens=max(16, min(600, int(request.get("max_tokens", 300)))))
    return {"ok": True, "content": out["choices"][0]["message"]["content"].strip(), "model": LLM_FILE.rsplit(".", 1)[0]}


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else ""
    if mode == "serve" and len(sys.argv) > 2:
        os.environ.setdefault("HF_HUB_OFFLINE", "1")
        serve(sys.argv[2])
    elif mode == "once":
        sys.stdout.write(answer(sys.stdin.readline()) + "\n")
    elif mode == "generate":
        os.environ.setdefault("HF_HUB_OFFLINE", "1")
        try:
            result = generate(json.loads(sys.stdin.read(MAX_LINE)))
        except Exception as error:   # noqa: BLE001
            result = {"ok": False, "error": "generate_failed", "detail": repr(error)[:200]}
        sys.stdout.write(json.dumps(result, separators=(",", ":")) + "\n")
    elif mode == "download":   # image build: fetch the search models into ADMIN_SEARCH_MODELS
        ok = embedder() is not None
        ok = (reranker() is not None) and ok
        sys.exit(0 if ok else 1)
    elif mode == "download-llm":   # image build: fetch the language model (its own step: it is the largest file)
        sys.exit(0 if llm_path(download=True) else 1)
    else:
        sys.stderr.write(__doc__)
        sys.exit(2)


if __name__ == "__main__":
    main()
