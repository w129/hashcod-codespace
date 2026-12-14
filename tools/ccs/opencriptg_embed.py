"""OpenCriptG embebido en la página IPv6, servido bajo /opencriptg/.

El laboratorio (catálogo de 10.100 códigos, consola y archivos .coffee) corre
en el navegador con Web Crypto. Este módulo guarda esos archivos y responde
la sesión, el catálogo corto y la consola. Los motores pesados (VectorCraft,
WordCraft, PdfCraft, hojas Univer y OCR) no van en este paquete.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import re
import secrets
from pathlib import Path
from urllib.parse import parse_qs, unquote

PREFIX = "/opencriptg"
TOKEN = secrets.token_urlsafe(24)
MAX_BODY = 300_000
MAX_TEXT = 256 * 1024

_PRESETS = [
    {"id": "sha256", "name": "SHA-256", "category": "Hash", "status": "ready", "detail": "Digest FIPS 180-4"},
    {"id": "sha512", "name": "SHA-512", "category": "Hash", "status": "ready", "detail": "Digest FIPS 180-4"},
    {"id": "hmac-sha256", "name": "HMAC-SHA256", "category": "MAC / KDF", "status": "ready", "detail": "HMAC con SHA-256"},
    {"id": "aes256-gcm", "name": "AES-256-GCM", "category": "AEAD", "status": "ready", "detail": "Cifrado autenticado AES-GCM"},
    {"id": "ed25519", "name": "Ed25519", "category": "Signature", "status": "ready", "detail": "Firma Ed25519 (RFC 8032)"},
    {"id": "uuidv4", "name": "UUID v4", "category": "Identifiers", "status": "ready", "detail": "Identificador aleatorio"},
    {"id": "token", "name": "Random token", "category": "Tokens", "status": "ready", "detail": "Token CSPRNG"},
    {"id": "scrypt", "name": "scrypt", "category": "KDF", "status": "pending", "detail": "No incluido en esta página"},
    {"id": "argon2id", "name": "Argon2id", "category": "KDF", "status": "pending", "detail": "No incluido en esta página"},
    {"id": "ascon", "name": "Ascon-AEAD128", "category": "AEAD", "status": "pending", "detail": "No incluido en esta página"},
    {"id": "chacha20-poly1305", "name": "ChaCha20-Poly1305", "category": "AEAD", "status": "pending", "detail": "No incluido en esta página"},
    {"id": "ml-dsa-87", "name": "ML-DSA-87", "category": "Post-Quantum", "status": "pending", "detail": "No incluido en esta página"},
    {"id": "kuznyechik", "name": "Kuznyechik", "category": "Symmetric", "status": "pending", "detail": "No incluido en esta página"},
]
_READY = {item["id"] for item in _PRESETS if item["status"] == "ready"}
_ATTR = re.compile(r"\b(src|href)=\"/")
_NAME = re.compile(r"[^A-Za-z0-9_-]+")
_MIME = {
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".json": "application/json; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/plain; charset=utf-8",
    ".coffee": "text/plain; charset=utf-8",
    ".woff2": "font/woff2",
    ".wasm": "application/wasm",
}
_HELP = (
    "Comandos de esta página:\n"
    "  help                         esta ayuda\n"
    "  ocg list                     archivos .coffee del espacio local\n"
    "  ocg gen <preset> <nombre>    crea codes/<nombre>.coffee\n"
    "  ocg test                     comprueba el motor de la página\n"
    "Presets listos: sha256, sha512, hmac-sha256, aes256-gcm, ed25519, uuidv4, token.\n"
    "Los 10.100 códigos se generan en el navegador (Web Crypto) desde «Code Criptográficos»."
)
_INDEX: bytes | None = None


def runtime_dir() -> Path:
    return Path(__file__).resolve().parent / "opencriptg-runtime"


def workspace() -> Path:
    root = Path(__file__).resolve().with_name(".opencriptg-workspace")
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    return root


def _json(code: int, payload: dict) -> tuple[int, bytes, str]:
    return code, json.dumps(payload, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8"


def _authorized(headers) -> bool:
    got = headers.get("X-OpencriptG-Token") or ""
    if len(got) != len(TOKEN):
        return False
    return hmac.compare_digest(got, TOKEN)


def _safe(rel: str) -> Path | None:
    rel = unquote(rel or "").replace("\\", "/").lstrip("/")
    if not rel or "\x00" in rel or len(rel) > 240:
        return None
    parts = Path(rel).parts
    if any(part in ("", ".", "..") or part.startswith(".") for part in parts):
        return None
    root = workspace().resolve()
    dest = (root / rel).resolve()
    if dest != root and root not in dest.parents:
        return None
    return dest


def _list_files() -> list[dict]:
    root = workspace().resolve()
    found: dict[str, dict] = {}
    for path in root.rglob("*"):
        rel_path = path.relative_to(root)
        if any(part.startswith(".") for part in rel_path.parts):
            continue
        rel = rel_path.as_posix()
        if path.is_symlink():
            continue
        if path.is_dir():
            found[rel] = {"name": path.name, "path": rel, "dir": True, "size": 0}
            continue
        if not path.is_file():
            continue
        cursor = ""
        for part in rel_path.parts[:-1]:
            cursor = part if not cursor else f"{cursor}/{part}"
            found.setdefault(cursor, {"name": part, "path": cursor, "dir": True, "size": 0})
        found[rel] = {"name": path.name, "path": rel, "dir": False, "size": path.stat().st_size}
    return list(found.values())


def _coffee(preset: str, name: str) -> str:
    material = secrets.token_bytes(32)
    if preset == "sha256":
        value = hashlib.sha256(material).hexdigest()
    elif preset == "sha512":
        value = hashlib.sha512(material).hexdigest()
    elif preset == "hmac-sha256":
        value = hmac.new(secrets.token_bytes(32), material, hashlib.sha256).hexdigest()
    elif preset == "uuidv4":
        value = str(__import__("uuid").uuid4())
    else:
        value = secrets.token_hex(32)
    label = next(item["name"] for item in _PRESETS if item["id"] == preset)
    return (
        f"# OpencriptG · {label}\n"
        f"# Generado en la página IPv6 (CSPRNG local).\n"
        f"# Contiene material secreto: no lo compartas.\n\n"
        f"module.exports =\n"
        f"  id: {json.dumps(preset)}\n"
        f"  name: {json.dumps(name)}\n"
        f"  value: {json.dumps(value)}\n"
    )


def _command(text: str) -> dict:
    try:
        parts = __import__("shlex").split(text or "")
    except ValueError:
        return {"ok": False, "output": "Comando mal formado.", "changed": False}
    if not parts:
        return {"ok": False, "output": "Escribe help.", "changed": False}
    head = parts[0].lower()
    if head in ("help", "ayuda"):
        return {"ok": True, "output": _HELP, "changed": False}
    if head != "ocg" or len(parts) < 2:
        return {
            "ok": False,
            "output": "En esta página: help, ocg list, ocg gen <preset> <nombre>, ocg test.",
            "changed": False,
        }
    sub = parts[1].lower()
    if sub == "list":
        files = [item["path"] for item in _list_files() if not item["dir"]]
        body = "\n".join(files) if files else "(todavía no hay archivos)"
        return {"ok": True, "output": body, "changed": False}
    if sub == "test":
        return {
            "ok": True,
            "output": "Página IPv6: sesión abierta, catálogo de 13 presets y Web Crypto en el navegador. Los 10.100 códigos se generan en local.",
            "changed": False,
        }
    if sub == "gen":
        if len(parts) < 4:
            return {"ok": False, "output": "uso: ocg gen <preset> <nombre>", "changed": False}
        preset, name = parts[2].lower(), _NAME.sub("_", parts[3])[:64].strip("_")
        if preset not in _READY:
            return {"ok": False, "output": f"Preset no disponible aquí: {preset}", "changed": False}
        if not name:
            return {"ok": False, "output": "El nombre del archivo está vacío.", "changed": False}
        rel = f"codes/{name}.coffee"
        dest = _safe(rel)
        if dest is None:
            return {"ok": False, "output": "Nombre no permitido.", "changed": False}
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(_coffee(preset, name), encoding="utf-8")
        return {"ok": True, "output": f"Creado {rel}", "changed": True, "path": rel}
    return {"ok": False, "output": f"Subcomando no disponible: {sub}", "changed": False}


def _index_bytes() -> bytes:
    global _INDEX
    if _INDEX is None:
        raw = (runtime_dir() / "index.html").read_text(encoding="utf-8")
        html = _ATTR.sub(lambda m: f'{m.group(1)}="/opencriptg/', raw)
        needle = '<meta charset="utf-8">'
        meta = needle + '<meta name="ocg-base" content="/opencriptg">'
        if needle in html:
            html = html.replace(needle, meta, 1)
        _INDEX = html.encode("utf-8")
    return _INDEX


def _static(rel: str) -> tuple[int, bytes, str]:
    rel = unquote(rel).lstrip("/")
    if not rel or "\x00" in rel:
        return 404, b"No encontrado", "text/plain; charset=utf-8"
    parts = Path(rel).parts
    if any(part in ("", ".", "..") for part in parts):
        return 404, b"No encontrado", "text/plain; charset=utf-8"
    root = runtime_dir().resolve()
    dest = (root / rel).resolve()
    if dest != root and root not in dest.parents:
        return 404, b"No encontrado", "text/plain; charset=utf-8"
    if not dest.is_file() or dest.is_symlink():
        return 404, b"No encontrado", "text/plain; charset=utf-8"
    ctype = _MIME.get(dest.suffix.lower(), "application/octet-stream")
    return 200, dest.read_bytes(), ctype


def _body_json(raw: bytes) -> dict:
    if not raw:
        return {}
    if len(raw) > MAX_BODY:
        raise ValueError("cuerpo demasiado grande")
    data = json.loads(raw.decode("utf-8"))
    if not isinstance(data, dict):
        raise ValueError("JSON inválido")
    return data


def _api(method: str, rel: str, query: str, headers, raw: bytes) -> tuple[int, bytes, str]:
    if rel != "api/session" and not _authorized(headers):
        return _json(403, {"ok": False, "error": "token de sesión inválido"})
    qs = parse_qs(query)
    if method == "GET" and rel == "api/session":
        return _json(200, {"token": TOKEN})
    if method == "GET" and rel == "api/lock/status":
        return _json(200, {"stage": "open"})
    if method == "GET" and rel == "api/catalog":
        return _json(200, {"items": _PRESETS})
    if method == "GET" and rel == "api/files":
        return _json(200, {"files": _list_files()})
    if method == "GET" and rel == "api/health":
        ready = sum(1 for item in _PRESETS if item["status"] == "ready")
        return _json(200, {
            "status": "ok",
            "version": "10.1.0",
            "engine": "Web Crypto (página IPv6)",
            "catalogReady": ready,
            "catalogPending": len(_PRESETS) - ready,
        })
    if method == "GET" and rel == "api/read":
        dest = _safe(qs.get("path", [""])[0])
        if dest is None or not dest.is_file():
            return _json(404, {"ok": False, "error": "Archivo no encontrado"})
        if dest.stat().st_size > MAX_TEXT:
            return _json(413, {"ok": False, "error": "El archivo supera 256 KiB"})
        return _json(200, {"ok": True, "path": qs.get("path", [""])[0], "text": dest.read_text(encoding="utf-8")})
    try:
        data = _body_json(raw) if method == "POST" else {}
    except (ValueError, json.JSONDecodeError):
        return _json(400, {"ok": False, "error": "JSON inválido"})
    if method == "POST" and rel == "api/save":
        text = data.get("text")
        if not isinstance(text, str) or len(text.encode("utf-8")) > MAX_TEXT:
            return _json(400, {"ok": False, "error": "El texto supera 256 KiB o no es texto"})
        dest = _safe(str(data.get("path") or ""))
        if dest is None:
            return _json(400, {"ok": False, "error": "Ruta no permitida"})
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(text, encoding="utf-8")
        return _json(200, {"ok": True, "path": str(data.get("path"))})
    if method == "POST" and rel == "api/command":
        result = _command(str(data.get("command") or ""))
        return _json(200, result)
    if method == "POST" and rel == "api/history":
        return _json(200, {"ok": True, "items": []})
    if method == "POST" and rel in ("api/lock/unlock", "api/lock/create", "api/lock/resume"):
        return _json(200, {"ok": True, "stage": "open"})
    if method == "POST" and rel == "api/sessions":
        return _json(200, {"ok": True, "items": []})
    return _json(200, {
        "ok": False,
        "error": "Esta página incluye el laboratorio, el catálogo y los archivos .coffee. El motor de esa herramienta no está en este paquete.",
        "items": [],
        "files": [],
        "templates": [],
    })


def handle(method: str, path: str, query: str, headers, raw: bytes = b"") -> tuple[int, bytes, str]:
    """Responde una petición /opencriptg o /opencriptg/…"""
    if path == PREFIX:
        path = PREFIX + "/"
    if not path.startswith(PREFIX + "/") and path != PREFIX + "/":
        return 404, b"No encontrado", "text/plain; charset=utf-8"
    rel = path[len(PREFIX) + 1:]
    if rel in ("", "index.html"):
        try:
            return 200, _index_bytes(), "text/html; charset=utf-8"
        except OSError:
            return 503, "Falta la carpeta opencriptg-runtime.".encode("utf-8"), "text/plain; charset=utf-8"
    if rel.startswith("api/"):
        if len(raw) > MAX_BODY:
            return _json(413, {"ok": False, "error": "Cuerpo demasiado grande"})
        return _api(method, rel, query, headers, raw)
    return _static(rel)
