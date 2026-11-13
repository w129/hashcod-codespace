"""HTTP handlers, all behind Jupyter's authentication (``@tornado.web.authenticated``) and, for POST/PUT, its XSRF check
(APIHandler). There is no endpoint that runs an arbitrary command: each one calls a fixed service."""
from __future__ import annotations

import json

import tornado
from jupyter_server.base.handlers import APIHandler

from .. import audit
from ..security import MAX_BODY, Refused, valid_project
from ..services import Projects, engine, runtime_status


class Base(APIHandler):
    @property
    def cfg(self):
        return self.settings["cns_config"]

    def user_name(self) -> str:
        u = self.current_user
        return getattr(u, "username", None) or str(u or "anonymous")

    def reply(self, data, status: int = 200) -> None:
        self.set_status(status)
        self.set_header("Cache-Control", "no-store")
        self.finish(json.dumps(data, ensure_ascii=False))

    def body(self) -> dict:
        if len(self.request.body or b"") > MAX_BODY:
            raise Refused("Solicitud demasiado grande.", 413)
        try:
            data = json.loads(self.request.body or b"{}")
        except ValueError as e:
            raise Refused("JSON no válido.") from e
        if not isinstance(data, dict):
            raise Refused("Se esperaba un objeto JSON.")
        return data

    def fail(self, e: Refused, op: str) -> None:
        audit.record(self.user_name(), op, "rechazado", reason=str(e))
        self.reply({"error": str(e)}, e.status)


class RuntimeHandler(Base):
    @tornado.web.authenticated
    def get(self):
        data = runtime_status(self.cfg.real_operations, self.cfg.dokploy_url)
        audit.record(self.user_name(), "runtime", "ok", available=",".join(a["name"] for a in data["adapters"] if a["available"]) or "ninguno")
        self.reply(data)


class NetworksHandler(Base):
    @tornado.web.authenticated
    def get(self):
        data = runtime_status(self.cfg.real_operations, self.cfg.dokploy_url)
        self.reply({"networks": [dict(n, adapter=a["name"]) for a in data["adapters"] if a["available"] for n in a["networks"]], "origin": "runtime"})


class RealOperationHandler(Base):
    """Metrics and diagnosis against the real runtime. Disabled unless the server's configuration enables real operations; even
    then this version refuses them, because no verified adapter for live counters or probes is included (it says so)."""
    op = "real"

    def _refuse(self):
        if not self.cfg.real_operations:
            return self.fail(Refused("Las operaciones de red reales están desactivadas en este servidor (ContainerNetworkStudio.real_operations).", 403), self.op)
        return self.fail(Refused("Esta versión no incluye un adaptador verificado para esta operación real.", 501), self.op)

    @tornado.web.authenticated
    def get(self):
        self._refuse()

    @tornado.web.authenticated
    def post(self):
        self._refuse()


class MetricsHandler(RealOperationHandler):
    op = "metrics"


class DiagnoseHandler(RealOperationHandler):
    op = "diagnose"


class ProjectsHandler(Base):
    @tornado.web.authenticated
    def get(self, name: str = ""):
        store = Projects(self.cfg.projects_dir)
        try:
            self.reply(store.read(name) if name else {"projects": store.list()})
        except Refused as e:
            self.fail(e, "project-read")

    @tornado.web.authenticated
    def put(self, name: str = ""):
        store = Projects(self.cfg.projects_dir)
        try:
            saved = store.write(valid_project(name), self.body())
            audit.record(self.user_name(), "project-write", "ok", project=saved)
            self.reply({"saved": saved})
        except Refused as e:
            self.fail(e, "project-write")


class EngineHandler(Base):
    @tornado.web.authenticated
    def post(self):
        try:
            self.reply(engine(self.body()))
        except Refused as e:
            self.fail(e, "engine")


HANDLERS = [
    ("runtime", RuntimeHandler),
    ("networks", NetworksHandler),
    ("metrics", MetricsHandler),
    ("diagnose", DiagnoseHandler),
    ("projects", ProjectsHandler),
    (r"projects/([^/]+)", ProjectsHandler),
    ("engine", EngineHandler),
]
