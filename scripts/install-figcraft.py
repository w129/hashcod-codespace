"""Install the pinned upstream FigCraft browser bundle for Railway and desktop."""
import hashlib
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from zipfile import ZipFile

VERSION = "0.18.1"
BUNDLE = f"figcraft-web-{VERSION}"
URL = f"https://github.com/storytold/figcraft/releases/download/v{VERSION}/{BUNDLE}.zip"
SHA256 = "2fbeb93f5022b0a7cc9d8528f1ed7e2b54c94d213ef79e65128aa898c399f02b"


def install(destination: Path) -> None:
    # The output directory is generated in a fresh Docker stage or desktop checkout.
    with tempfile.TemporaryDirectory() as tmp:
        archive = Path(tmp) / "figcraft.zip"
        subprocess.run(["curl", "--fail", "--location", "--silent", "--show-error",
                        "--retry", "4", "--retry-all-errors", "--connect-timeout", "20",
                        "--max-time", "240", "--output", str(archive), URL], check=True)
        if hashlib.sha256(archive.read_bytes()).hexdigest() != SHA256:
            raise ValueError("FigCraft archive checksum mismatch")
        with ZipFile(archive) as bundle:
            bundle.extractall(tmp)
        root = Path(tmp) / BUNDLE
        index = root / "index.html"
        html = index.read_text(encoding="utf-8")
        # Use a same-origin external module so the editor can keep the platform's strict script CSP.
        bootstrap = re.search(r'<script type="module">(.*?)</script>', html, re.S)
        if not bootstrap or not list(root.glob("*.wasm")):
            raise ValueError("FigCraft bundle is missing its bootstrap or engine")
        (root / "bootstrap.js").write_text(bootstrap[1], encoding="utf-8")
        index.write_text(html[:bootstrap.start()] + '<script type="module" src="./bootstrap.js"></script>'
                         + html[bootstrap.end():], encoding="utf-8")
        shutil.copytree(root, destination)


if __name__ == "__main__":
    install(Path(sys.argv[1]))
