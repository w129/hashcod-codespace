"""Runtime adapters. Each one reports, honestly, what it can see on THIS machine: availability, OS, version, capabilities,
permissions, networks, supported operations and errors. They are read-only: they list and inspect networks; none of them
creates, changes or deletes a network or a container. Docker, Podman and containerd manage networks differently, so each
adapter reads its own runtime's format and nothing is assumed across them."""
from __future__ import annotations

import json
import os
import platform
import shutil
from dataclasses import asdict, dataclass, field
from pathlib import Path
from urllib.parse import urlparse

from ..security import Refused, run


@dataclass
class AdapterInfo:
    name: str
    available: bool = False
    os: str = platform.system()
    version: str = ""
    capabilities: list[str] = field(default_factory=list)
    permissions: list[str] = field(default_factory=list)
    networks: list[dict] = field(default_factory=list)
    operations: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)

    def to_json(self) -> dict:
        return asdict(self)


class Adapter:
    name = "base"

    def describe(self) -> AdapterInfo:  # pragma: no cover - interface
        raise NotImplementedError


def _subnets(cfg: dict) -> list[str]:
    out: list[str] = []
    for s in cfg.get("subnets") or []:
        if isinstance(s, dict) and s.get("subnet"):
            out.append(str(s["subnet"]))
    return out


class PodmanAdapter(Adapter):
    """``podman network ls --format json`` (Podman 4+, netavark or CNI backend)."""
    name = "podman"

    def describe(self) -> AdapterInfo:
        info = AdapterInfo(self.name, capabilities=["list-networks"], permissions=["lectura"])
        if not shutil.which("podman"):
            info.errors.append("podman no está en el PATH.")
            return info
        try:
            code, out, err = run(["podman", "version", "--format", "{{.Client.Version}}"])
            info.version = out.strip() if code == 0 else ""
            code, out, err = run(["podman", "network", "ls", "--format", "json"])
            if code != 0:
                info.errors.append((err or "podman network ls falló").strip()[:300])
                return info
            data = json.loads(out or "[]")
            info.networks = [{"name": n.get("name") or n.get("Name", ""), "driver": n.get("driver") or n.get("Driver", ""), "subnets": _subnets(n)} for n in data if isinstance(n, dict)]
            info.available = True
            info.operations = ["networks"]
        except (Refused, ValueError) as e:
            info.errors.append(str(e))
        return info


class ContainerdAdapter(Adapter):
    """containerd through ``nerdctl network ls`` (nerdctl configures containerd networks with CNI)."""
    name = "containerd"

    def describe(self) -> AdapterInfo:
        info = AdapterInfo(self.name, capabilities=["list-networks"], permissions=["lectura"])
        if not shutil.which("nerdctl"):
            info.errors.append("nerdctl no está en el PATH (containerd necesita nerdctl para administrar redes CNI).")
            return info
        try:
            code, out, _ = run(["nerdctl", "version", "--format", "{{.Client.Version}}"])
            info.version = out.strip() if code == 0 else ""
            code, out, err = run(["nerdctl", "network", "ls", "--format", "{{json .}}"])
            if code != 0:
                info.errors.append((err or "nerdctl network ls falló").strip()[:300])
                return info
            nets = []
            for line in out.splitlines():
                try:
                    n = json.loads(line)
                except ValueError:
                    continue
                nets.append({"name": n.get("Name", ""), "driver": n.get("Driver", ""), "subnets": []})
            info.networks, info.available, info.operations = nets, True, ["networks"]
        except Refused as e:
            info.errors.append(str(e))
        return info


class CniEnvAdapter(Adapter):
    """A CNI environment on Linux: the configuration directory (default /etc/cni/net.d) and the plugin binaries in CNI_PATH.
    Only reads files; never executes a plugin."""
    name = "cni"

    def __init__(self, conf_dir: str | None = None, bin_dirs: str | None = None):
        self.conf_dir = Path(conf_dir or os.environ.get("CNI_CONF_DIR") or "/etc/cni/net.d")
        self.bin_dirs = [Path(p) for p in (bin_dirs or os.environ.get("CNI_PATH") or "/opt/cni/bin").split(os.pathsep) if p]

    def describe(self) -> AdapterInfo:
        info = AdapterInfo(self.name, capabilities=["read-configs", "list-plugins"], permissions=["lectura"])
        if platform.system() != "Linux":
            info.errors.append("Los plugins CNI de Linux necesitan un entorno Linux compatible (WSL2, VM o servidor); en Windows solo se diseñan, validan y simulan.")
            return info
        plugins = sorted({p.name for d in self.bin_dirs if d.is_dir() for p in d.iterdir() if p.is_file() and os.access(p, os.X_OK)})
        info.capabilities.append("plugins:" + ",".join(plugins[:40]))
        if not self.conf_dir.is_dir():
            info.errors.append(f"{self.conf_dir} no existe o no es legible.")
            return info
        for f in sorted(self.conf_dir.iterdir())[:100]:
            if f.suffix not in (".conf", ".conflist", ".json") or not f.is_file() or f.stat().st_size > 1_000_000:
                continue
            try:
                d = json.loads(f.read_text(encoding="utf-8"))
            except (OSError, ValueError) as e:
                info.errors.append(f"{f.name}: {e}")
                continue
            first = (d.get("plugins") or [d])[0] if isinstance(d, dict) else {}
            ranges = ((first.get("ipam") or {}).get("ranges") or []) if isinstance(first, dict) else []
            info.networks.append({"name": d.get("name", f.stem), "driver": first.get("type", "") if isinstance(first, dict) else "",
                                  "subnets": [r.get("subnet") for rs in ranges for r in rs if isinstance(r, dict) and r.get("subnet")], "file": f.name})
        info.available = bool(plugins) or bool(info.networks)
        info.operations = ["networks", "configs"]
        return info


class DokployAdapter(Adapter):
    """Dokploy's management API (read-only). The token comes from the DOKPLOY_TOKEN environment variable of the SERVER and is
    never sent to the browser or written to the log."""
    name = "dokploy"

    def __init__(self, url: str = ""):
        self.url = (url or os.environ.get("DOKPLOY_URL") or "").rstrip("/")

    def describe(self) -> AdapterInfo:
        info = AdapterInfo(self.name, capabilities=["list-projects"], permissions=["lectura"])
        if not self.url:
            info.errors.append("Dokploy no está configurado (DOKPLOY_URL).")
            return info
        if urlparse(self.url).scheme != "https":
            info.errors.append("DOKPLOY_URL debe usar https.")
            return info
        token = os.environ.get("DOKPLOY_TOKEN", "")
        if not token:
            info.errors.append("Falta DOKPLOY_TOKEN en el entorno del servidor.")
            return info
        import urllib.request
        try:
            req = urllib.request.Request(self.url + "/api/project.all", headers={"x-api-key": token, "accept": "application/json"})
            with urllib.request.urlopen(req, timeout=8) as r:  # noqa: S310 - https enforced above
                data = json.loads(r.read(1_000_000) or b"[]")
            info.networks = [{"name": p.get("name", ""), "driver": "dokploy-project", "subnets": []} for p in data if isinstance(p, dict)]
            info.available, info.operations = True, ["projects"]
        except Exception as e:  # noqa: BLE001 - reported, never raised to the browser
            info.errors.append(f"Dokploy no respondió: {type(e).__name__}")
        return info


def all_adapters(dokploy_url: str = "") -> list[Adapter]:
    return [PodmanAdapter(), ContainerdAdapter(), CniEnvAdapter(), DokployAdapter(dokploy_url)]
