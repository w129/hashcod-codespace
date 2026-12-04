"""Loopback-only API called by Hashcod's authenticated PHP boundary."""

import asyncio
import base64
import binascii
from contextlib import asynccontextmanager, closing
import hmac
import sys
import uuid

from fastapi import FastAPI, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, StrictStr, model_validator
from starlette.exceptions import HTTPException
import yaml

from engine import MAX_EXPORT_BYTES, MAX_MODEL_BYTES, MiniredError, Runtime
from mrn_a01 import MAX_EPOCHS, build_mrn_a01
from store import Store


def error_response(code, message, status):
    return JSONResponse({"ok": False, "code": code, "error": message}, status_code=status)


class PrivateBoundary:
    def __init__(self, app, key_provider):
        self.app, self.key_provider = app, key_provider

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        headers = scope.get("headers", [])
        keys = [v for k, v in headers if k.lower() == b"x-hashcod-minired-key"]
        owners = [v for k, v in headers if k.lower() == b"x-hashcod-minired-owner"]
        expected = self.key_provider()
        if len(keys) != 1 or not expected or not hmac.compare_digest(keys[0], expected.encode("ascii")):
            return await error_response("unauthorized", "Acceso privado no autorizado.", 401)(scope, receive, send)
        try:
            if len(owners) != 1:
                raise ValueError()
            owner = str(uuid.UUID(owners[0].decode("ascii")))
        except (ValueError, UnicodeError):
            return await error_response("invalid_owner", "Falta una cuenta válida.", 401)(scope, receive, send)
        scope.setdefault("state", {})["owner"] = owner
        if scope["path"] == "/internal/minired/package":
            maximum = 12 * 1024 * 1024
        elif scope["path"] == "/internal/minired/admin/publish":
            maximum = 12 * 1024 * 1024
        elif scope["path"] in ("/internal/minired/mrn-a01/entrenar", "/internal/minired/mrn-a01/construir"):
            maximum = 2 * 1024 * 1024
        else:
            maximum = 768 * 1024
        lengths = [value for key, value in headers if key.lower() == b"content-length"]
        try:
            if len(lengths) > 1 or (lengths and (int(lengths[0]) < 0 or int(lengths[0]) > maximum)):
                raise ValueError()
        except ValueError:
            return await error_response("request_too_large", "La petición supera el tamaño permitido.", 413)(scope, receive, send)
        body = bytearray()
        try:
            async with asyncio.timeout(20):
                while True:
                    event = await receive()
                    if event["type"] == "http.disconnect":
                        return
                    body.extend(event.get("body", b""))
                    if len(body) > maximum:
                        return await error_response("request_too_large", "La petición supera el tamaño permitido.", 413)(scope, receive, send)
                    if not event.get("more_body", False):
                        break
        except TimeoutError:
            return await error_response("request_timeout", "La petición tardó demasiado.", 408)(scope, receive, send)
        delivered = False

        async def bounded_receive():
            nonlocal delivered
            if not delivered:
                delivered = True
                return {"type": "http.request", "body": bytes(body), "more_body": False}
            return await receive()

        await self.app(scope, bounded_receive, send)


class Payload(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Package(Payload):
    model_base64: StrictStr = Field(min_length=4, max_length=4 * ((MAX_MODEL_BYTES + 2) // 3))
    metadata: dict


class Skills(Payload):
    skills_usuario: list[StrictStr] | None = None
    skills: list[StrictStr] | None = None

    @model_validator(mode="after")
    def one_skills_field(self):
        if (self.skills_usuario is None) == (self.skills is None):
            raise ValueError("Se requiere exactamente un campo de skills.")
        return self

    def values(self):
        return self.skills_usuario if self.skills_usuario is not None else self.skills


class MrnA01Training(Payload):
    roles_skills: dict
    epocas: int = Field(400, ge=10, le=MAX_EPOCHS)


class Feedback(Payload):
    prediction_id: uuid.UUID | None = None
    skills_usuario: list[StrictStr] | None = None
    rol_correcto: StrictStr = Field(min_length=1, max_length=200)

    @model_validator(mode="after")
    def one_source(self):
        if (self.prediction_id is None) == (self.skills_usuario is None):
            raise ValueError("Usa una predicción o un perfil de skills.")
        return self


class AdminPublish(Payload):
    owner: uuid.UUID
    model_base64: StrictStr = Field(min_length=4, max_length=4 * ((MAX_MODEL_BYTES + 2) // 3))
    metadata: dict


class AdminAssign(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: uuid.UUID
    owner: uuid.UUID


def export_page(store, owner, after, limit):
    rows = []
    header = {"schema_version": 1, "source": "hashcod-minired-feedback", "observations": rows}
    size = len(yaml.safe_dump({**header, "observations": []}, allow_unicode=True).encode("utf-8"))
    has_more = False
    with closing(store.observations(owner, after, limit)) as observations:
        for observation in observations:
            addition = len(yaml.safe_dump([observation], allow_unicode=True, sort_keys=False).encode("utf-8"))
            if len(rows) >= limit or size + addition > MAX_EXPORT_BYTES - 128:
                has_more = True
                if not rows:
                    raise MiniredError("observation_too_large", "La observación supera el tamaño de exportación permitido.", 413)
                break
            rows.append(observation)
            size += addition
    text = yaml.safe_dump(header, allow_unicode=True, sort_keys=False)
    if len(text.encode("utf-8")) > MAX_EXPORT_BYTES:
        raise MiniredError("export_too_large", "La página de exportación supera el límite permitido.", 413)
    return {"ok": True, "yaml": text, "observations": rows, "next_cursor": rows[-1]["id"] if rows else after, "has_more": has_more, "count": len(rows)}


def startup_reason(exc):
    """Why the runtime could not start, without the DSN, host, user or server message (those can carry secrets)."""
    name = type(exc).__name__
    if isinstance(exc, MiniredError):
        hint = " Revisa HASHCOD_MINIRED_DATABASE_URL: servidor caído, red, credenciales o límite de conexiones." if exc.code == "database_unavailable" else ""
        return f"{exc.message} ({exc.code}).{hint}"
    if name == "OperationalError":
        return "no hay conexión con la base de datos de mini redes (HASHCOD_MINIRED_DATABASE_URL: servidor caído, red, credenciales o límite de conexiones)"
    sqlstate = getattr(exc, "sqlstate", None)
    if sqlstate:
        return f"la base de datos respondió con un error (SQLSTATE {sqlstate}, {name})"
    if isinstance(exc, ValueError):
        return f"configuración inválida ({name}: clave privada o certificado)"
    return f"error inesperado ({name})"


def create_app(store=None, key=None):
    @asynccontextmanager
    async def lifespan(application):
        try:
            from serve import internal_key
            application.state.key = key if key is not None else internal_key()
            selected_store = store if store is not None else Store()
            selected_store.ensure_schema()
            application.state.runtime = Runtime(selected_store)
        except Exception as exc:
            # Never put a psycopg connection error/DSN into a lifespan traceback: only a safe reason (class, SQLSTATE) reaches the log.
            print(f"[minired] no se pudo iniciar: {startup_reason(exc)}", file=sys.stderr, flush=True)
            raise RuntimeError("No se pudo iniciar el servicio privado de mini redes.") from None
        yield

    application = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    application.state.key = ""
    application.add_middleware(PrivateBoundary, key_provider=lambda: application.state.key)

    @application.exception_handler(MiniredError)
    async def minired_error(request, exc):
        return error_response(exc.code, exc.message, exc.status)

    @application.exception_handler(RequestValidationError)
    async def invalid_request(request, exc):
        return error_response("invalid_request", "La petición no tiene el formato requerido.", 422)

    @application.exception_handler(HTTPException)
    async def http_error(request, exc):
        return error_response("not_found" if exc.status_code == 404 else "invalid_request", "Ruta o petición no disponible.", exc.status_code)

    @application.exception_handler(Exception)
    async def unavailable(request, exc):
        return error_response("service_unavailable", "El servicio de mini redes no está disponible temporalmente.", 503)

    @application.get("/internal/minired/status")
    def status(request: Request):
        return request.app.state.runtime.status(request.state.owner)

    @application.post("/internal/minired/package")
    def package(data: Package, request: Request):
        try:
            model = base64.b64decode(data.model_base64, validate=True)
        except (ValueError, binascii.Error):
            raise MiniredError("invalid_model", "El paquete ONNX no está codificado correctamente.") from None
        return request.app.state.runtime.publish(request.state.owner, model, data.metadata)

    @application.post("/internal/minired/predict")
    def predict(data: Skills, request: Request):
        return request.app.state.runtime.predict(request.state.owner, data.values())

    @application.post("/internal/minired/mrn-a01/entrenar")
    def entrenar_mrn_a01(data: MrnA01Training, request: Request):
        onnx_bytes, metadata, audit, history = build_mrn_a01(data.roles_skills, epochs=data.epocas)
        result = request.app.state.runtime.publish(request.state.owner, onnx_bytes, metadata, origin="entrenada")
        return {**result, "auditoria_dedicacion": audit, "historial_entrenamiento": history}

    # OpencriptG: entrena SIN publicar. La MRN vuelve al panel para cifrarse con el code elegido (OpencriptG › MRN); en el registro
    # no queda nada en claro hasta que se asigna a una cuenta (admin/publish).
    @application.post("/internal/minired/mrn-a01/construir")
    def construir_mrn_a01(data: MrnA01Training, request: Request):
        onnx_bytes, metadata, audit, history = build_mrn_a01(data.roles_skills, epochs=data.epocas)
        return {"ok": True, "model_base64": base64.b64encode(onnx_bytes).decode("ascii"), "metadata": metadata,
                "auditoria_dedicacion": audit, "historial_entrenamiento": history}

    # --- Admin › MRN (solo el PHP del administrador llega aquí; la clave privada protege todo el servicio) -------------
    @application.get("/internal/minired/admin/models")
    def admin_models(request: Request, before: str | None = Query(None, max_length=40), owner: uuid.UUID | None = Query(None),
                     limit: int = Query(50, ge=1, le=200)):
        from datetime import datetime
        if before is not None:
            try:
                datetime.fromisoformat(before)
            except ValueError:
                raise MiniredError("invalid_cursor", "Cursor no válido.") from None
        rows, more, totals = request.app.state.runtime.store.admin_models(before, str(owner) if owner else None, limit)
        return {"ok": True, "models": rows, "has_more": more, "next_cursor": rows[-1]["created_at"] if rows else None,
                "total": totals["total"], "accounts": totals["cuentas"]}

    @application.get("/internal/minired/admin/model")
    def admin_model(request: Request, id: uuid.UUID = Query(...)):
        row = request.app.state.runtime.store.admin_model(str(id))
        metadata = row["metadata"]
        return {"ok": True, "id": str(row["id"]), "owner_id": str(row["owner_id"]), "version": row["version"], "origen": row["origen"],
                "arquitectura": row["arquitectura"], "precision": row["precision"], "created_at": row["created_at"].isoformat(),
                "activa": bool(row["activa"]), "metadata": metadata, "model_base64": base64.b64encode(bytes(row["model"])).decode("ascii")}

    @application.post("/internal/minired/admin/assign")
    def admin_assign(data: AdminAssign, request: Request):
        row = request.app.state.runtime.store.admin_model(str(data.id))
        result = request.app.state.runtime.publish(str(data.owner), bytes(row["model"]), row["metadata"], origin="asignada", source_model=str(data.id))
        return {**result, "owner_id": str(data.owner), "asignada_desde": str(data.id)}

    # OpencriptG › MRN: activa en una cuenta una MRN que llega ya descifrada (validada igual que una subida; queda como «asignada»)
    @application.post("/internal/minired/admin/publish")
    def admin_publish(data: AdminPublish, request: Request):
        try:
            model = base64.b64decode(data.model_base64, validate=True)
        except (ValueError, binascii.Error):
            raise MiniredError("invalid_model", "El paquete ONNX no está codificado correctamente.") from None
        result = request.app.state.runtime.publish(str(data.owner), model, data.metadata, origin="asignada")
        return {**result, "owner_id": str(data.owner)}

    @application.post("/internal/minired/feedback")
    def feedback(data: Feedback, request: Request):
        return request.app.state.runtime.feedback(request.state.owner, str(data.prediction_id) if data.prediction_id else None, data.skills_usuario, data.rol_correcto)

    @application.get("/internal/minired/export")
    def export(request: Request, after: int = Query(0, ge=0, le=9223372036854775807), limit: int = Query(100, ge=1, le=500)):
        return export_page(request.app.state.runtime.store, request.state.owner, after, limit)

    return application


app = create_app()
