"""Registers the handlers under ``<base_url>/cns/api/`` behind Jupyter's own authentication and XSRF protection."""
from __future__ import annotations

import sys
from pathlib import Path

from jupyter_server.utils import url_path_join
from tornado.web import StaticFileHandler
from traitlets import Bool, Unicode
from traitlets.config import Configurable

from .handlers import HANDLERS


class ContainerNetworkStudio(Configurable):
    """Configuration (jupyter_server_config.py: ``c.ContainerNetworkStudio.real_operations = True``)."""

    real_operations = Bool(False, config=True, help="Permite operaciones de red reales (diagnóstico y métricas del runtime). Desactivado por defecto.")
    projects_dir = Unicode("", config=True, help="Carpeta de proyectos del servidor (por defecto, <jupyter data dir>/container-network-studio/projects).")
    dokploy_url = Unicode("", config=True, help="URL https de la API de Dokploy (también DOKPLOY_URL). El token solo se lee de la variable DOKPLOY_TOKEN.")


def _jupyter_server_extension_points():
    return [{"module": "container_network_studio"}]


def _load_jupyter_server_extension(serverapp):
    cfg = ContainerNetworkStudio(parent=serverapp)
    serverapp.web_app.settings["cns_config"] = cfg
    base = url_path_join(serverapp.web_app.settings["base_url"], "cns", "api")
    routes = [(url_path_join(base, path), handler) for path, handler in HANDLERS]
    # the browser engine (cns.wasm, copied by scripts/install.py) at <base_url>/cns/, where the frontend looks for it
    engine = Path(sys.prefix) / "share" / "jupyter" / "container-network-studio" / "engine"
    if engine.is_dir():
        routes.append((url_path_join(serverapp.web_app.settings["base_url"], "cns", r"((?!api/)[\w.-]+)"), StaticFileHandler, {"path": str(engine)}))
    serverapp.web_app.add_handlers(".*$", routes)
    serverapp.log.info("Container Network Studio: extensión de servidor cargada (operaciones reales %s)", "ACTIVADAS" if cfg.real_operations else "desactivadas")
