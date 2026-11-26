"""Private inference process and bounded deployment readiness probe.

Only HTTPS, also on loopback: the runtime serves TLS on 127.0.0.1:8098 with its own certificate (EC P-256 for the IP 127.0.0.1,
created once in data_storage/minired-tls or HASHCOD_MINIRED_TLS_DIR). The platform (minired-api.php) trusts that certificate as
its only CA, checks peer and host and pins its public key; this readiness probe does the same.
"""
import fcntl
import json
import os
from pathlib import Path
import secrets
import ssl
import stat
import subprocess
import sys
import tempfile
import time
import urllib.request

RUNTIME_URL = 'https://127.0.0.1:8098'


def tls_dir():
    configured = os.environ.get('HASHCOD_MINIRED_TLS_DIR')
    return Path(configured) if configured else Path(__file__).resolve().parent.parent / 'data_storage/minired-tls'


def ensure_tls():
    """The runtime's certificate and key (created once, under a lock: the server and its probe may start together)."""
    directory = tls_dir()
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    cert, key = directory / 'cert.pem', directory / 'key.pem'
    with open(directory / '.lock', 'w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if not (cert.is_file() and key.is_file()):
            work = Path(tempfile.mkdtemp(prefix='.tls-', dir=directory))
            try:
                subprocess.run(['openssl', 'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes',
                                '-days', '3650', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1',
                                '-addext', 'basicConstraints=critical,CA:TRUE', '-keyout', str(work / 'key.pem'), '-out', str(work / 'cert.pem')],
                               check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30)
                os.chmod(work / 'key.pem', 0o600)
                os.chmod(work / 'cert.pem', 0o644)
                os.replace(work / 'key.pem', key)      # la clave primero: un certificado visible siempre tiene su clave
                os.replace(work / 'cert.pem', cert)
            finally:
                for leftover in work.glob('*'):
                    leftover.unlink()
                work.rmdir()
    return str(cert), str(key)


def internal_key():
    configured = os.environ.get('HASHCOD_MINIRED_INTERNAL_KEY')
    if configured:
        return validate_key(configured)
    filename = os.environ.get('HASHCOD_MINIRED_INTERNAL_KEY_FILE') or str(
        Path(__file__).resolve().parent.parent / 'data_storage/security/minired-internal.key')
    path = Path(filename)
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    # Publish only complete bytes: startup probe and worker may initialize concurrently.
    if not path.exists():
        fd, temporary = tempfile.mkstemp(prefix='.minired-key-', dir=path.parent)
        try:
            with os.fdopen(fd, 'w', encoding='ascii') as stream:
                stream.write(secrets.token_hex(32))
                stream.flush()
                os.fsync(stream.fileno())
            try:
                os.link(temporary, path)
            except FileExistsError:
                pass
        finally:
            os.unlink(temporary)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(fd, 'r', encoding='ascii') as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or stat.S_IMODE(info.st_mode) & 0o077:
            raise ValueError('Private runtime key permissions are invalid')
        return validate_key(stream.read(257))


def validate_key(value):
    if not 32 <= len(value) <= 256 or any(c not in 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-' for c in value):
        raise ValueError('Private runtime key is invalid')
    return value


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def check_ready():
    key = internal_key()
    cert, _ = ensure_tls()
    context = ssl.create_default_context(cafile=cert)   # solo su propio certificado; se comprueba el host (IP 127.0.0.1)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect(), urllib.request.HTTPSHandler(context=context))
    request = urllib.request.Request(RUNTIME_URL + '/internal/minired/status', headers={
        'X-Hashcod-Minired-Key': key,
        'X-Hashcod-Minired-Owner': '00000000-0000-0000-0000-000000000000',
    })
    for _ in range(30):
        try:
            with opener.open(request, timeout=1) as response:
                data = json.loads(response.read(4096))
                if response.status == 200 and data.get('ok') is True:
                    print('[minired] runtime ready', flush=True)
                    return 0
        except (OSError, ValueError):
            pass
        time.sleep(0.3)
    print('[minired] runtime startup failed', file=sys.stderr)
    return 1


if __name__ == '__main__':
    if sys.argv[1:] == ['--check']:
        sys.exit(check_ready())
    if sys.argv[1:]:
        sys.exit('Usage: serve.py [--check]')
    internal_key()
    cert, key = ensure_tls()
    import uvicorn
    uvicorn.run('app:app', host='127.0.0.1', port=8098, workers=1, ssl_certfile=cert, ssl_keyfile=key,
                limit_concurrency=12, timeout_keep_alive=5, access_log=False, log_level='warning')
