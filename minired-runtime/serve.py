"""Private inference process and bounded deployment readiness probe."""
import json
import os
from pathlib import Path
import secrets
import stat
import sys
import tempfile
import time
import urllib.request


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
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    request = urllib.request.Request('http://127.0.0.1:8098/internal/minired/status', headers={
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
    import uvicorn
    uvicorn.run('app:app', host='127.0.0.1', port=8098, workers=1,
                limit_concurrency=12, timeout_keep_alive=5, access_log=False, log_level='warning')
