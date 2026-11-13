"""Services behind the handlers: runtime status (adapters), project storage and the engine CLI (go/cmd/cns-cli) when built."""
from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

from ..adapters import all_adapters
from ..security import MAX_BODY, Refused, valid_project


def runtime_status(real_operations: bool, dokploy_url: str = "") -> dict:
    adapters = [a.describe().to_json() for a in all_adapters(dokploy_url)]
    if real_operations:
        for a in adapters:
            if a["available"] and a["name"] in ("podman", "containerd"):
                a["operations"] = sorted(set(a["operations"]) | {"metrics", "diagnose"})
    return {"realOperationsEnabled": bool(real_operations), "adapters": adapters}


class Projects:
    """Topologies stored by the server (one JSON file per project, name.cnsnet.json, inside one folder)."""

    def __init__(self, folder: str = ""):
        if not folder:
            from jupyter_core.paths import jupyter_data_dir
            folder = str(Path(jupyter_data_dir()) / "container-network-studio" / "projects")
        self.dir = Path(folder)

    def list(self) -> list[str]:
        return sorted(p.name for p in self.dir.glob("*.cnsnet.json")) if self.dir.is_dir() else []

    def read(self, name: str) -> dict:
        p = self.dir / valid_project(name)
        if not p.is_file():
            raise Refused("Proyecto no encontrado.", 404)
        return json.loads(p.read_text(encoding="utf-8"))

    def write(self, name: str, body: dict) -> str:
        valid_project(name)
        if not isinstance(body, dict) or body.get("schema") != "hashcod.cns/topology":
            raise Refused("No es una topología de Container Network Studio.")
        text = json.dumps(body, ensure_ascii=False, indent=2) + "\n"
        if len(text.encode()) > MAX_BODY:
            raise Refused("Proyecto demasiado grande.", 413)
        self.dir.mkdir(parents=True, exist_ok=True)
        tmp = self.dir / f".{name}.tmp"
        tmp.write_text(text, encoding="utf-8")
        os.replace(tmp, self.dir / name)
        return name


def engine(request: dict) -> dict:
    """Runs cns-cli (the same Go engine as the browser) with ONE JSON request on stdin, if it was built (scripts/install.py)."""
    exe = os.environ.get("CNS_CLI") or shutil.which("cns-cli")
    if not exe:
        raise Refused("El motor cns-cli no está instalado en este servidor.", 404)
    if request.get("op") not in ("validate", "allocate", "capabilities"):
        raise Refused("Operación no permitida.")
    p = subprocess.run([exe], input=json.dumps(request), capture_output=True, text=True, timeout=10, check=False, shell=False)  # noqa: S603
    try:
        return json.loads(p.stdout or "{}")
    except ValueError as e:
        raise Refused("Respuesta no válida del motor.", 502) from e
