"""Reconstruct the exact signed offline PdfCraft Android app from the upstream release."""
import hashlib
import os
from pathlib import Path
import shutil
import sys
import tempfile
import urllib.request

ROOT = Path(__file__).resolve().parent
WEB_URL = "https://github.com/storytold/pdfcraft/releases/download/v0.21.1/pdfcraft-web-0.21.1.zip"
WEB_SHA256 = "fe9708d46af191aebb56f70eb32cf8b112b0b9452d17ae6ba3a8c4a8665fe748"
APK_SHA256 = "99d35fd96560929e23ada3928e76a5595f00b3993bfdde589a62abb62fc56547"


def digest(path):
    result = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(block)
    return result.hexdigest()


def build(output):
    output.parent.mkdir(parents=True, exist_ok=True)
    if output.is_file() and digest(output) == APK_SHA256:
        return
    with tempfile.TemporaryDirectory(dir=output.parent) as work:
        dest = Path(work) / "pdfcraft.apk"
        source = os.environ.get("PDFCRAFT_WEB_ZIP")
        if source:
            archive = Path(source)
        else:
            archive = Path(work) / "upstream.zip"
            request = urllib.request.Request(WEB_URL, headers={"User-Agent": "Hashcod-PdfCraft/0.21.1"})
            with urllib.request.urlopen(request, timeout=120) as response, archive.open("wb") as file:
                shutil.copyfileobj(response, file)
        if digest(archive) != WEB_SHA256:
            raise ValueError("Unexpected SHA-256 for PdfCraft web release")
        with dest.open("wb") as file:
            for part in (ROOT / "prefix.bin", archive, ROOT / "suffix.bin"):
                with part.open("rb") as data:
                    shutil.copyfileobj(data, file)
        if digest(dest) != APK_SHA256:
            raise ValueError("Signed APK SHA-256 mismatch")
        os.replace(dest, output)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python3 build.py OUTPUT_APK")
    build(Path(sys.argv[1]).resolve())
