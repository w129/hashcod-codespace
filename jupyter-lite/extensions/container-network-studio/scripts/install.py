#!/usr/bin/env python3
"""Installs or updates Container Network Studio in an existing JupyterLab 4 (Windows, macOS or Linux) from the prebuilt extension.

No Docker, no build, no download: it copies `labextension/` into the Jupyter environment of the Python that runs it
(<sys.prefix>/share/jupyter/labextensions/@hashcod/container-network-studio), which JupyterLab loads on its next start.

  - compatibility: JupyterLab 4.x must be importable by this Python;
  - integrity: every file is checked against install-manifest.json (SHA-256) before anything is touched;
  - already installed with the same files: nothing is done (fast start stays fast);
  - update: the previous version is kept as a backup and restored if the check after copying fails; the last 3 backups stay;
  - the installed version is recorded in share/jupyter/container-network-studio-install.json;
  - user settings (~/.jupyter/lab/user-settings) and notebooks are never touched.

  - with --with-server (default when the folder is present): installs the optional Jupyter Server extension from server/ with pip
    WITHOUT downloading anything (--no-deps --no-build-isolation: it uses the jupyter_server you already have) and copies the
    browser engine (cns.wasm) to share/jupyter/container-network-studio/engine, served by that extension at <jupyter>/cns/.
    Real network operations stay disabled; nothing needs administrator rights.

Usage:  python install.py [--source DIR] [--check] [--uninstall] [--no-server]
"""
import argparse, hashlib, json, os, shutil, subprocess, sys, time
from pathlib import Path

NAME = "@hashcod/container-network-studio"
HERE = Path(__file__).resolve().parent


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


def tree_hash(root: Path) -> dict:
    return {p.relative_to(root).as_posix(): sha256(p) for p in sorted(root.rglob("*")) if p.is_file()}


def jupyterlab_version() -> str:
    try:
        import jupyterlab  # noqa: F401
        return jupyterlab.__version__
    except Exception:
        return ""


def target_dir() -> Path:
    return Path(sys.prefix) / "share" / "jupyter" / "labextensions" / "@hashcod" / "container-network-studio"


def backups_dir() -> Path:
    """Backups live outside labextensions/, so JupyterLab never mistakes one for an installed extension."""
    return Path(sys.prefix) / "share" / "jupyter" / "container-network-studio-backups"


def state_file() -> Path:
    return Path(sys.prefix) / "share" / "jupyter" / "container-network-studio-install.json"


def listed_ok() -> bool:
    """JupyterLab's own view: `jupyter labextension list` must show the extension enabled and OK."""
    try:
        out = subprocess.run([sys.executable, "-m", "jupyter", "labextension", "list"], capture_output=True, text=True, timeout=120)
    except Exception:
        return False
    text = out.stdout + out.stderr
    return any(NAME in line and "enabled" in line and "OK" in line for line in text.splitlines())


def install_server() -> None:
    """Optional runtime mode + the engine for a local JupyterLab. Never downloads: if jupyter_server is missing, it says so."""
    engine_src = HERE.parent / "go" / "dist"
    engine_dst = Path(sys.prefix) / "share" / "jupyter" / "container-network-studio" / "engine"
    if (engine_src / "cns.wasm").is_file():
        if not (engine_dst / "cns.json").is_file() or tree_hash(engine_dst) != tree_hash(engine_src):
            shutil.rmtree(engine_dst, ignore_errors=True)
            shutil.copytree(engine_src, engine_dst)
        print(f"Motor CNI (WebAssembly) en {engine_dst}")
    else:
        print("Aviso: el paquete no trae go/dist (motor). Las funciones de libcni y host-local mostrarán «no disponible».")
    server = HERE.parent / "server"
    if not (server / "pyproject.toml").is_file():
        return
    try:
        import jupyter_server  # noqa: F401
    except Exception:
        print("Aviso: este Python no tiene jupyter_server; se omite la extensión de servidor (el modo local funciona igual).")
        return
    want = next((l.split("=", 1)[1].strip().strip('"') for l in (server / "pyproject.toml").read_text(encoding="utf-8").splitlines() if l.startswith("version")), "")
    try:
        from importlib.metadata import version as installed
        if installed("container-network-studio-server") == want:
            print(f"Extensión de servidor {want} ya instalada; no se reinstala.")
            return
    except Exception:
        pass
    r = subprocess.run([sys.executable, "-m", "pip", "install", "--no-deps", "--no-build-isolation", "--no-index", "--upgrade", str(server)], capture_output=True, text=True, timeout=600)
    print("Extensión de servidor instalada (operaciones reales desactivadas)." if r.returncode == 0 else f"Aviso: no se instaló la extensión de servidor: {r.stderr.strip()[-300:]}")


def main() -> int:
    ap = argparse.ArgumentParser(description="Instala o actualiza Container Network Studio en JupyterLab 4")
    ap.add_argument("--source", default=str(HERE.parent / "labextension"), help="carpeta labextension/ precompilada")
    ap.add_argument("--manifest", default=str(HERE.parent / "install-manifest.json"))
    ap.add_argument("--check", action="store_true", help="solo comprobar la instalación")
    ap.add_argument("--uninstall", action="store_true", help="quitar la extensión (se guarda una copia)")
    ap.add_argument("--no-server", action="store_true", help="no instalar la extensión de servidor ni el motor")
    a = ap.parse_args()
    target = target_dir()

    if a.check:
        ok = target.is_dir() and listed_ok()
        print(("OK " if ok else "NO ") + f"Container Network Studio en {target}")
        return 0 if ok else 1

    version = jupyterlab_version()
    if not version.startswith("4."):
        print(f"ERROR: se necesita JupyterLab 4 en este Python ({sys.executable}); encontrado: {version or 'ninguno'}")
        return 2

    stamp = time.strftime("%Y%m%d-%H%M%S")
    if a.uninstall:
        if target.is_dir():
            backups_dir().mkdir(parents=True, exist_ok=True)
            backup = backups_dir() / stamp
            shutil.move(str(target), str(backup))
            print(f"Desinstalado. Copia en {backup}")
        state_file().unlink(missing_ok=True)
        return 0

    source = Path(a.source)
    manifest = json.loads(Path(a.manifest).read_text(encoding="utf-8"))
    files = tree_hash(source)
    if files != manifest["files"]:
        bad = sorted(set(files.items()) ^ set(manifest["files"].items()))
        print(f"ERROR: los archivos no coinciden con install-manifest.json ({len(bad)} diferencias); no se instaló nada")
        return 3

    if target.is_dir() and tree_hash(target) == files:
        print(f"Container Network Studio {manifest['version']} ya está instalado; nada que hacer.")
        if not a.no_server:
            install_server()
        return 0

    target.parent.mkdir(parents=True, exist_ok=True)
    backups_dir().mkdir(parents=True, exist_ok=True)
    staging = backups_dir() / f"new-{stamp}"
    shutil.copytree(source, staging)
    backup = None
    if target.is_dir():
        backup = backups_dir() / stamp
        shutil.move(str(target), str(backup))
    shutil.move(str(staging), str(target))

    if not listed_ok():
        shutil.rmtree(target, ignore_errors=True)
        if backup:
            shutil.move(str(backup), str(target))
        print("ERROR: JupyterLab no reconoce la extensión instalada; se restauró la versión anterior")
        return 4

    backups = sorted(p for p in backups_dir().iterdir() if p.is_dir() and not p.name.startswith("new-"))
    for old in backups[:-3]:
        shutil.rmtree(old, ignore_errors=True)
    state_file().write_text(json.dumps({"name": NAME, "version": manifest["version"], "installedAt": stamp, "jupyterlab": version,
                                        "files": len(files), "backup": backup.name if backup else None}, indent=1), encoding="utf-8")
    print(f"Container Network Studio {manifest['version']} instalado en {target}" + (f" (copia anterior en {backup})" if backup else ""))
    if not a.no_server:
        install_server()
    print("Reinicia JupyterLab (o recarga la página) para usarlo.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
