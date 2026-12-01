"""Install the original Rust presenterm release after verifying its SHA256."""
import hashlib
import http.client
import io
import platform
import secrets
import time
from pathlib import Path
import tarfile
import urllib.error
import urllib.request
import zipfile

VERSION = "0.16.1"
ASSETS = {
    ("Linux", "x86_64"): ("x86_64-unknown-linux-musl.tar.gz", "87512d7c88c3d961c7687aca3519f83c2b7611a550cf769c67c6f7948e8b8f54"),
    ("Linux", "aarch64"): ("aarch64-unknown-linux-musl.tar.gz", "c03c3744609d61587aac9dda4f431912748bd70d88d4fa6c0440b079001c64c3"),
    ("Windows", "AMD64"): ("x86_64-pc-windows-msvc.zip", "301bc9111db499cb79fb305048b1aad56d3fe91b2c713396fed60ec0c1d2c90c"),
}

MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024
MAX_ATTEMPTS = 5
RETRY_HTTP = {401, 403, 408, 429, 500, 502, 503, 504, 618}

def download_release(url, digest):
    """Request a fresh signed redirect on each attempt, never reuse its URL."""
    for attempt in range(MAX_ATTEMPTS):
        # GitHub release redirects can be cached past their JWT expiry.
        fresh_url = f"{url}?download_nonce={secrets.token_hex(12)}"
        request = urllib.request.Request(fresh_url, headers={
            "User-Agent": "Hashcod-Presenterm-Installer/1.0",
            "Cache-Control": "no-cache, no-store, max-age=0",
            "Pragma": "no-cache",
        })
        try:
            with urllib.request.urlopen(request, timeout=90) as response:
                data = response.read(MAX_DOWNLOAD_BYTES + 1)
        except (urllib.error.URLError, TimeoutError, http.client.IncompleteRead) as error:
            if isinstance(error, urllib.error.HTTPError):
                if error.code not in RETRY_HTTP:
                    raise
                reason = f"HTTP {error.code}"
                error.close()
            else:
                reason = type(error).__name__
            if attempt == MAX_ATTEMPTS - 1:
                raise RuntimeError(f"Presenterm download failed after {MAX_ATTEMPTS} attempts ({reason})") from None
            delay = 2 ** attempt
            print(f"Presenterm download attempt {attempt + 1} failed ({reason}); retrying with a fresh URL in {delay}s", flush=True)
            time.sleep(delay)
            continue
        if len(data) > MAX_DOWNLOAD_BYTES:
            raise RuntimeError("presenterm release exceeds download size limit")
        if hashlib.sha256(data).hexdigest() != digest:
            raise RuntimeError("presenterm release checksum mismatch")
        return data
    raise RuntimeError("Presenterm download failed")

def install():
    suffix, digest = ASSETS[(platform.system(), platform.machine())]
    url = f"https://github.com/mfontanini/presenterm/releases/download/v{VERSION}/presenterm-{VERSION}-{suffix}"
    data = download_release(url, digest)
    name = "presenterm.exe" if suffix.endswith(".zip") else "presenterm"
    if suffix.endswith(".zip"):
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            member = next(item for item in archive.infolist() if not item.is_dir() and Path(item.filename).name == name)
            binary = archive.read(member)
    else:
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
            member = next(item for item in archive.getmembers() if item.isfile() and Path(item.name).name == name)
            binary = archive.extractfile(member).read()
    destination = Path(__file__).resolve().parent / "bin" / name
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_bytes(binary)
    destination.chmod(0o755)
    print(f"Installed verified presenterm {VERSION}")

if __name__ == "__main__":
    install()
