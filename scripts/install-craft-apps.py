"""Instala las apps de ArtCraft (github.com/storytold, MIT OR Apache-2.0) para OpencriptG, tal cual (docs/ARTCRAFT.md).

Cada una es la versión web oficial de su release (el mismo zip que publican), con versión y SHA-256 fijados: si un archivo no
coincide, la construcción se para. Lo único que se cambia es dónde van los scripts que el index.html trae escritos dentro:
se pasan a archivos del mismo origen (inline-N.js), en el mismo orden y con el mismo tipo, para que la página cumpla la CSP de
OpencriptG sin 'unsafe-inline'; y el motor .wasm se guarda comprimido (.wasm.gz). Uso: python3 install-craft-apps.py /destino   (deja /destino/<app>/ y /destino/apps.json)
"""
import gzip
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from zipfile import ZipFile

# (app, versión, SHA-256 del zip web de esa release)
APPS = [
    ("photocraft", "0.23.1", "3a498eb517bca6cec89f9c6b1fc6448269a05428c8a3a4637c16817da157f03c"),
    ("vectorcraft", "0.24.1", "de31befd175476f252e3563b4b1fdc6c887d5842b33fb7d1f5fdf007dc7633aa"),
    ("filmcraft", "0.20.1", "1cf3072e3f3b6535fcd024d6f6ab2a16cf7776345d868037dc630de0ad0dbbb8"),
    ("lightcraft", "0.21.1", "57147383a46eaab3b0cc036acf9443b221450c6a19f5dc303ae165bb9678b8cb"),
    ("effectcraft", "0.24.1", "8adc985f345d73207abc69a27938905aba1729b63c6c9b332d0244a7567424f1"),
    ("designcraft", "0.20.1", "50fb2bebce1f48065318953393626b84b25cd1736c556e523275dadc46ae6906"),
    ("figcraft", "0.18.1", "2fbeb93f5022b0a7cc9d8528f1ed7e2b54c94d213ef79e65128aa898c399f02b"),
    ("wordcraft", "0.18.1", "3daa7c2d1f209a7eeb2527fcefa3fe31e875848fb1970d68f54edae55fe0bc9f"),
    ("soundcraft", "0.20.1", "ca7c03c53cf4b7ec9ae26ef2cbde5d86566d006127040fe694fb95f9773a34e4"),
    ("deckcraft", "0.18.1", "3196e537fcfab538aaa2e88584bc74e29bb584459b916ab584ac22fbafe32db5"),
    ("cadcraft", "0.20.1", "300e870c50b66d371055915ba95e3ddbfd4c45431466d5214743b5dcab95a0e1"),
    ("gridcraft", "0.19.1", "48c5d1b101befebb3c5ba3b7a14914f01c3207934813ed07dc4251b7ae116a78"),
    ("texturecraft", "0.6.1", "6dea6a9f77a161cba3258ab4c6db591bdb4dd32b7385d16a7db997ab671a5f3b"),
    ("craft-anything", "0.6.1", "e87273b5c0181785ce9059f5348353be44e18b4ba6485203babc26ef17f71d84"),
]

INLINE = re.compile(r"<script(?P<attrs>(?:(?!\bsrc=)[^>])*)>(?P<body>.*?)</script>", re.S | re.I)


def externalize_scripts(root: Path) -> int:
    """Pasa cada <script> en línea de index.html a inline-N.js, en su sitio y con sus atributos (type="module" incluido)."""
    index = root / "index.html"
    html = index.read_text(encoding="utf-8")
    count = 0

    def move(m: re.Match) -> str:
        nonlocal count
        body = m.group("body")
        if not body.strip():
            return m.group(0)
        name = f"inline-{count}.js"
        (root / name).write_text(body, encoding="utf-8")
        count += 1
        return f'<script{m.group("attrs")} src="./{name}"></script>'

    html = INLINE.sub(move, html)
    index.write_text(html, encoding="utf-8")
    return count


def fix_snippets(root: Path) -> None:
    """Un cargador en una subcarpeta (PhotoCraft 0.23.1: app/photocraft-web.js) importa ./snippets/… relativo a sí mismo, pero
    el zip solo trae snippets/ en la raíz: sin esto la app se queda en «Loading…». Se copia la carpeta donde se busca."""
    snippets = root / "snippets"
    if not snippets.is_dir():
        return
    for js in root.rglob("*.js"):
        if js.parent == root or "snippets" in js.parts:
            continue
        if "./snippets/" in js.read_text(encoding="utf-8", errors="ignore") and not (js.parent / "snippets").exists():
            shutil.copytree(snippets, js.parent / "snippets")


def fetch(app: str, version: str, sha: str, tmp: Path) -> Path:
    bundle = f"{app}-web-{version}"
    url = f"https://github.com/storytold/{app}/releases/download/v{version}/{bundle}.zip"
    archive = tmp / f"{bundle}.zip"
    subprocess.run(["curl", "--fail", "--location", "--silent", "--show-error", "--retry", "4", "--retry-all-errors",
                    "--connect-timeout", "20", "--max-time", "600", "--output", str(archive), url], check=True)
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    if digest != sha:
        raise ValueError(f"{app}: el SHA-256 del zip no coincide ({digest})")
    return archive


def install(destination: Path, cache: Path | None = None) -> None:
    destination.mkdir(parents=True, exist_ok=True)
    manifest = []
    with tempfile.TemporaryDirectory() as t:
        tmp = Path(t)
        for app, version, sha in APPS:
            local = cache / f"{app}-web-{version}.zip" if cache else None
            if local and local.is_file() and hashlib.sha256(local.read_bytes()).hexdigest() == sha:
                archive = local
            else:
                archive = fetch(app, version, sha, tmp)
            with ZipFile(archive) as z:
                z.extractall(tmp / app)
            root = tmp / app / f"{app}-web-{version}"
            if not (root / "index.html").is_file() or not list(root.rglob("*.wasm")):
                raise ValueError(f"{app}: al paquete le falta index.html o el motor .wasm")
            moved = externalize_scripts(root)
            fix_snippets(root)
            # El motor (.wasm) se guarda ya comprimido: OpencriptG lo sirve con Content-Encoding: gzip (imagen 3 veces más pequeña).
            for wasm in root.rglob("*.wasm"):
                with open(wasm, "rb") as src, gzip.open(f"{wasm}.gz", "wb", compresslevel=9) as dst:
                    shutil.copyfileobj(src, dst)
                wasm.unlink()
            out = destination / app
            if out.exists():
                shutil.rmtree(out)
            shutil.copytree(root, out)
            manifest.append({"app": app, "version": version, "sha256": sha, "scripts": moved})
            print(f"{app} {version}: instalado ({moved} scripts en archivos)")
    (destination / "apps.json").write_text(json.dumps(manifest, indent=1), encoding="utf-8")


if __name__ == "__main__":
    install(Path(sys.argv[1]), Path(sys.argv[2]) if len(sys.argv) > 2 else None)
