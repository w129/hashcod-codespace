#!/usr/bin/env python3
"""Envía un aviso con Apprise (github.com/caronc/apprise, BSD-2-Clause) a uno o más destinos. hashcod-notify-lib.php lo llama.

Lee un JSON por la entrada estándar (nada secreto viaja en la línea de órdenes ni en archivos):
  {"urls": ["tgram://…", …], "title": "…", "body": "…", "attach": [{"name": "qr.png", "b64": "…"}]}
Escribe un JSON con el resultado de cada destino, en el mismo orden: {"results": [{"ok": true|false, "error": "…"}]}.

Solo destinos cifrados (HTTPS o TLS): la plataforma ya los filtra al guardarlos y aquí se vuelve a comprobar. Un destino que pida no
verificar el certificado (verify=no) se rechaza. Los mensajes de error se devuelven sin los trozos de la URL (tokens, contraseñas).
"""
import base64
import ipaddress
import io
import json
import logging
import os
import re
import socket
import sys
import tempfile

import apprise

SECURE = {
    # servicios que siempre van por HTTPS
    "tgram", "discord", "slack", "msteams", "pover", "pbul", "twilio", "whatsapp",
    # variantes cifradas de los autoalojados (la versión sin «s» va por HTTP: no se admite)
    "jsons", "xmls", "forms", "ntfys", "gotifys", "matrixs", "mmosts", "rockets", "signals",
    # correo con TLS
    "mailtos",
}
NO_VERIFY = re.compile(r"[?&]verify=(no|false|0|off)\b", re.I)
# servicios autoalojados: el servidor lo elige quien escribe la dirección (en los demás es fijo)
HOSTED = {"jsons", "xmls", "forms", "ntfys", "gotifys", "matrixs", "mmosts", "rockets", "signals", "mailtos"}
INTERNAL_NAMES = re.compile(r"(^localhost$|\.(localhost|local|internal|lan|home|intranet|corp)$|^[^.]+$)")


def allowed(url: str) -> bool:
    scheme = url.split("://", 1)[0].lower() if "://" in url else ""
    return scheme in SECURE and not NO_VERIFY.search(url)


def url_host(url: str) -> str:
    rest = url.split("://", 1)[1]
    auth = re.split(r"[/?#]", rest, maxsplit=1)[0]
    host_port = auth.rsplit("@", 1)[-1]
    m = re.match(r"^\[([0-9a-fA-F:.]+)\](:\d+)?$", host_port)
    return (m.group(1) if m else re.sub(r":\d*$", "", host_port)).lower().rstrip(".")


def internal(url: str) -> bool:
    """Sin SSRF: el servidor de un destino autoalojado no puede ser la red interna, ni por IP ni por lo que su nombre resuelva ahora."""
    scheme = url.split("://", 1)[0].lower()
    if scheme not in HOSTED or os.environ.get("HASHCOD_NOTIFY_ALLOW_PRIVATE") == "1":
        return False
    host = url_host(url)
    if not host:
        return True
    try:
        return not ipaddress.ip_address(host).is_global
    except ValueError:
        pass
    if INTERNAL_NAMES.search(host):
        return True
    try:
        infos = socket.getaddrinfo(host, None)
    except OSError:
        return False  # no resuelve: Apprise fallará por su cuenta
    return any(not ipaddress.ip_address(i[4][0].split("%")[0]).is_global for i in infos)


def scrub(text: str, url: str) -> str:
    """Quita del mensaje los trozos de la URL que podrían ser secretos (tokens, usuarios, contraseñas, ids)."""
    for piece in sorted(set(re.split(r"[/:@?&=#.]+", url)), key=len, reverse=True):
        if len(piece) >= 6:
            text = text.replace(piece, "…")
    return re.sub(r"\s+", " ", text).strip()[:300]


def main() -> int:
    req = json.load(sys.stdin)
    urls = [str(u) for u in req.get("urls") or []][:20]
    title = str(req.get("title") or "")[:250]
    body = str(req.get("body") or "")[:4000]
    with tempfile.TemporaryDirectory(prefix="hashcod-apprise-") as tmp:
        files = []
        for i, a in enumerate((req.get("attach") or [])[:3]):
            name = re.sub(r"[^\w.\- ()]+", "_", str(a.get("name") or f"adjunto-{i}"))[:80] or f"adjunto-{i}"
            data = base64.b64decode(str(a.get("b64") or ""), validate=True)
            if len(data) > 8 * 1024 * 1024:
                continue
            path = os.path.join(tmp, name)
            with open(path, "wb") as fh:
                fh.write(data)
            files.append(path)
        attach = apprise.AppriseAttachment(files) if files else None
        results = []
        for url in urls:
            if not allowed(url):
                results.append({"ok": False, "error": "destino no cifrado o sin verificar el certificado"})
                continue
            if internal(url):
                results.append({"ok": False, "error": "el destino apunta a la red interna del servidor"})
                continue
            log = io.StringIO()
            handler = logging.StreamHandler(log)
            handler.setLevel(logging.WARNING)
            logger = logging.getLogger("apprise")
            logger.addHandler(handler)
            try:
                ap = apprise.Apprise()
                if not ap.add(url):
                    results.append({"ok": False, "error": "la dirección del destino no es válida"})
                    continue
                ok = bool(ap.notify(body=body, title=title, attach=attach))
                results.append({"ok": ok, "error": "" if ok else scrub(log.getvalue() or "el servicio rechazó el aviso", url)})
            except Exception as exc:  # un destino que falla no impide los demás
                results.append({"ok": False, "error": scrub(f"{type(exc).__name__}: {exc}", url)})
            finally:
                logger.removeHandler(handler)
    json.dump({"results": results}, sys.stdout)
    return 0


if __name__ == "__main__":
    sys.exit(main())
