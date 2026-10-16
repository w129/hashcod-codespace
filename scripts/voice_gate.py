#!/usr/bin/env python3
"""Admin voice gate: Whisper (what was said) + ECAPA-TDNN speaker embedding (who said it).

Whisper (https://github.com/openai/whisper, MIT) only transcribes. It cannot tell speakers apart, so
identity comes from a SpeechBrain ECAPA-TDNN embedding (Apache-2.0) compared with the enrolled voiceprint.

Commands (audio must be a 16 kHz mono WAV, already converted and length-capped by PHP):
  enroll <wav> [<wav> ...]           -> {"ok":true,"voiceprint":"<base64 float32[192]>"}
  check  <wav>   (JSON on stdin: {"voiceprint": "...", "phrase": "..."})
                                     -> {"ok":true,"speaker":0.71,"speakerOk":true,"phraseOk":true,"transcript":"..."}

Models are cached under HASHCOD_VOICE_MODELS (default data_storage/voice-models). Nothing here talks to the network
except the first model download.
"""
import base64
import difflib
import json
import os
import re
import struct
import sys
import unicodedata

MODELS = os.environ.get('HASHCOD_VOICE_MODELS') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data_storage', 'voice-models')
WHISPER_MODEL = os.environ.get('HASHCOD_VOICE_WHISPER_MODEL', 'tiny')
THRESHOLD = float(os.environ.get('HASHCOD_VOICE_THRESHOLD', '0.45'))
DIM = 192
MAX_SECONDS = 12


def fail(message, code=1):
    print(json.dumps({'ok': False, 'error': message}))
    sys.exit(code)


def load_wav(path):
    import soundfile as sf
    import torch
    data, rate = sf.read(path, dtype='float32', always_2d=False)
    if rate != 16000:
        fail('audio must be 16 kHz')
    if getattr(data, 'ndim', 1) != 1:
        data = data.mean(axis=1)
    if len(data) < 16000 * 1.0 or len(data) > 16000 * MAX_SECONDS:
        fail('audio length not allowed')
    return torch.from_numpy(data).unsqueeze(0), data


def embedder():
    import torch
    torch.set_num_threads(max(1, min(4, os.cpu_count() or 1)))
    from speechbrain.inference.speaker import EncoderClassifier
    src = os.path.join(MODELS, 'ecapa')
    return EncoderClassifier.from_hparams(source='speechbrain/spkrec-ecapa-voxceleb', savedir=src, run_opts={'device': 'cpu'})


def embed(model, tensor):
    import torch
    with torch.no_grad():
        vec = model.encode_batch(tensor).squeeze().cpu()
    vec = vec / vec.norm()
    return vec


def pack(vec):
    return base64.b64encode(struct.pack('<%df' % DIM, *vec.tolist())).decode()


def unpack(text):
    import torch
    raw = base64.b64decode(text, validate=True)
    if len(raw) != DIM * 4:
        fail('invalid voiceprint')
    vec = torch.tensor(struct.unpack('<%df' % DIM, raw))
    return vec / vec.norm()


def normalize(text):
    text = unicodedata.normalize('NFD', text.lower())
    text = ''.join(c for c in text if unicodedata.category(c) != 'Mn')
    return re.findall(r'[a-z0-9]+', text)


def phrase_matches(expected, heard):
    """The challenge words must be heard, in order, with small spelling slack. Whisper's small model may drop or mangle one word of
    five, so a 5-word challenge tolerates one miss; shorter phrases need every word. The speaker check is the real identity control."""
    want, got, at, missed = normalize(expected), normalize(heard), 0, 0
    if not want:
        return False
    allowed = 1 if len(want) >= 5 else 0
    for word in want:
        hit = None
        for i in range(at, len(got)):
            if difflib.SequenceMatcher(None, word, got[i]).ratio() >= 0.75:
                hit = i
                break
        if hit is None:
            missed += 1
            if missed > allowed:
                return False
        else:
            at = hit + 1
    return missed < len(want)


def load_asr():
    import whisper
    return whisper.load_model(WHISPER_MODEL, download_root=os.path.join(MODELS, 'whisper'), device='cpu')


def run_check(encoder, asr, wav, phrase, template):
    """Verdict in ~0.6 s once the models are loaded. The speaker net does not use extra cores well (1 thread is as fast as 4), Whisper does,
    so they run one after the other with the thread count each prefers, on the trimmed clip (speaker net: first 3 s of speech)."""
    import torch
    tensor, samples = load_wav(wav)
    torch.set_num_threads(1)
    score = float((embed(encoder, tensor[:, :16000 * 3]) * template).sum())
    torch.set_num_threads(max(1, min(4, os.cpu_count() or 1)))
    text = asr.transcribe(samples, language='es', fp16=False, temperature=0.0, condition_on_previous_text=False, without_timestamps=True)['text']
    return {'ok': True, 'speaker': round(score, 4), 'speakerOk': score >= THRESHOLD,
            'phraseOk': phrase_matches(phrase, text), 'transcript': text.strip()[:200]}


def warm_up(encoder, asr):
    """First inference of each net is slower (lazy kernels): burn it on 1.5 s of noise before the first real request."""
    import numpy as np
    import torch
    noise = (np.random.default_rng(0).standard_normal(24000) * 0.01).astype('float32')
    embed(encoder, torch.from_numpy(noise).unsqueeze(0))
    asr.transcribe(noise, language='es', fp16=False, temperature=0.0, without_timestamps=True)


SOCKET = os.environ.get('HASHCOD_VOICE_SOCKET') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data_storage', 'security', 'voice.sock')
IDLE_SECONDS = int(os.environ.get('HASHCOD_VOICE_IDLE', '300'))


def serve():
    """Warm worker: loads both models once and answers `check` requests over a private unix socket until idle for IDLE_SECONDS.
    PHP starts it when a voice challenge is issued, so the models load while the owner is reading the phrase and recording.
    Nothing stays resident when nobody is signing in (the process exits), so it costs memory only around an admin sign-in."""
    import socket
    import tempfile
    import time
    probe = socket.socket(socket.AF_UNIX)
    try:
        probe.connect(SOCKET)
        return                      # another worker is already alive
    except OSError:
        pass
    finally:
        probe.close()
    encoder, asr = embedder(), load_asr()
    warm_up(encoder, asr)
    # The socket appears only now: "connectable" therefore means "models loaded and warm", which is what PHP reports as ready.
    try:
        os.unlink(SOCKET)
    except FileNotFoundError:
        pass
    server = socket.socket(socket.AF_UNIX)
    server.bind(SOCKET)
    os.chmod(SOCKET, 0o600)
    server.listen(4)
    tmp = os.path.realpath(tempfile.gettempdir())
    last = time.time()
    while time.time() - last < IDLE_SECONDS:
        server.settimeout(5)
        try:
            conn, _ = server.accept()
        except socket.timeout:
            continue
        last = time.time()
        with conn:
            conn.settimeout(10)        # reading the request: a client that sends nothing must not hold the (serial) worker
            try:
                raw = b''
                while not raw.endswith(b'\n') and len(raw) < 16384:
                    chunk = conn.recv(4096)
                    if not chunk:
                        break
                    raw += chunk
                if not raw.strip():
                    continue            # a bare connect/close (PHP's liveness probe)
                req = json.loads(raw)
                wav = os.path.realpath(str(req.get('wav', '')))
                if os.path.dirname(wav) != tmp or not os.path.basename(wav).startswith('hcv'):
                    raise ValueError('wav path not allowed')
                conn.settimeout(120)   # the check itself may take a few seconds
                out = run_check(encoder, asr, wav, str(req.get('phrase', '')), unpack(str(req.get('voiceprint', ''))))
            except SystemExit:
                out = {'ok': False, 'error': 'audio rejected'}
            except Exception as exc:  # the worker must survive a bad request
                out = {'ok': False, 'error': type(exc).__name__}
            try:
                conn.sendall((json.dumps(out) + '\n').encode())
            except OSError:
                pass                    # the client gave up; the worker must keep serving
        last = time.time()
    server.close()
    try:
        os.unlink(SOCKET)
    except FileNotFoundError:
        pass


def main():
    if len(sys.argv) >= 2 and sys.argv[1] == 'serve':
        return serve()
    if len(sys.argv) < 3:
        fail('usage')
    command, paths = sys.argv[1], sys.argv[2:]
    if command == 'enroll':
        model = embedder()
        vectors = [embed(model, load_wav(p)[0]) for p in paths]
        mean = sum(vectors) / len(vectors)
        print(json.dumps({'ok': True, 'voiceprint': pack(mean / mean.norm())}))
        return
    if command == 'check':
        payload = json.loads(sys.stdin.read() or '{}')
        template = unpack(str(payload.get('voiceprint', '')))
        print(json.dumps(run_check(embedder(), load_asr(), paths[0], str(payload.get('phrase', '')), template)))
        return
    fail('unknown command')


if __name__ == '__main__':
    main()
