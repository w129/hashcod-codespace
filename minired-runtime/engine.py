"""Validated, immutable ONNX/metadata pairs and owner-scoped hot-swap cache."""

from collections import OrderedDict
from dataclasses import dataclass
import hashlib
import json
import math
import threading
from types import MappingProxyType
import unicodedata

import numpy as np
import onnx
from onnx import TensorProto, numpy_helper
import onnxruntime as ort

MAX_MODEL_BYTES = 8 * 1024 * 1024
MAX_METADATA_BYTES = 512 * 1024
MAX_SKILLS = 4096
MAX_ROLES = 256
MAX_REQUEST_SKILLS = 4096
MAX_EXPORT_BYTES = 1024 * 1024


class MiniredError(Exception):
    def __init__(self, code, message, status=422):
        self.code, self.message, self.status = code, message, status
        super().__init__(message)


def label(value, maximum=160):
    if not isinstance(value, str):
        raise MiniredError("invalid_metadata", "Los nombres deben ser texto.")
    value = unicodedata.normalize("NFC", value).strip()
    if not value or len(value) > maximum or any(unicodedata.category(c).startswith("C") for c in value):
        raise MiniredError("invalid_metadata", "Hay un nombre vacío, demasiado largo o no válido.")
    return value


def skill_name(value):
    return label(label(value).casefold())


def normalize_skills(values):
    if not isinstance(values, list) or not 1 <= len(values) <= MAX_REQUEST_SKILLS:
        raise MiniredError("invalid_skills", "Envía entre 1 y 4096 skills.")
    try:
        normalized = list(dict.fromkeys(skill_name(value) for value in values))
        if len(json.dumps(normalized, ensure_ascii=False).encode("utf-8")) > 256 * 1024:
            raise MiniredError("invalid_skills", "El perfil de skills supera 256 KiB.")
        return normalized
    except MiniredError as exc:
        raise MiniredError("invalid_skills", "Las skills deben ser nombres de texto válidos.") from exc


def _json_depth(value, depth=0):
    if depth > 16:
        raise MiniredError("invalid_metadata", "Los metadatos están demasiado anidados.")
    if isinstance(value, dict):
        if not all(isinstance(key, str) for key in value):
            raise MiniredError("invalid_metadata", "Los metadatos deben tener claves de texto.")
        for child in value.values():
            _json_depth(child, depth + 1)
    elif isinstance(value, list):
        for child in value:
            _json_depth(child, depth + 1)


def validate_metadata(metadata):
    if not isinstance(metadata, dict):
        raise MiniredError("invalid_metadata", "metadata.json debe ser un objeto JSON.")
    _json_depth(metadata)
    try:
        encoded = json.dumps(metadata, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    except (ValueError, TypeError, RecursionError) as exc:
        raise MiniredError("invalid_metadata", "Los metadatos no son JSON válido.") from exc
    if len(encoded.encode("utf-8")) > MAX_METADATA_BYTES:
        raise MiniredError("metadata_too_large", "metadata.json supera 512 KiB.", 413)
    skills, roles = metadata.get("skills_map"), metadata.get("roles_map")
    if not isinstance(skills, dict) or not 1 <= len(skills) <= MAX_SKILLS:
        raise MiniredError("invalid_metadata", "skills_map debe contener entre 1 y 4096 skills.")
    normalized = {}
    for key, index in skills.items():
        name = skill_name(key)
        if name in normalized or type(index) is not int:
            raise MiniredError("invalid_metadata", "skills_map contiene nombres repetidos o índices no enteros.")
        normalized[name] = index
    if sorted(normalized.values()) != list(range(len(normalized))):
        raise MiniredError("invalid_metadata", "Los índices de skills_map deben ser únicos y consecutivos desde 0.")
    if not isinstance(roles, dict) or not 1 <= len(roles) <= MAX_ROLES:
        raise MiniredError("invalid_metadata", "roles_map debe contener entre 1 y 256 roles.")
    if set(roles) != {str(i) for i in range(len(roles))}:
        raise MiniredError("invalid_metadata", "Los índices de roles_map deben ser consecutivos desde 0.")
    role_labels = tuple(label(roles[str(i)], 200) for i in range(len(roles)))
    if len(set(role_labels)) != len(role_labels):
        raise MiniredError("invalid_metadata", "Los nombres de rol deben ser únicos.")
    output_type = metadata.get("output_type", "logits")
    if output_type not in ("logits", "probabilities"):
        raise MiniredError("invalid_metadata", "output_type debe ser logits o probabilities.")
    vector_system = metadata.get("vector_system", {})
    if not isinstance(vector_system, dict):
        raise MiniredError("invalid_metadata", "vector_system debe ser un objeto JSON.")
    checksum = vector_system.get("onnx_sha256")
    if checksum is not None and (not isinstance(checksum, str) or len(checksum) != 64 or any(c not in "0123456789abcdef" for c in checksum)):
        raise MiniredError("invalid_metadata", "onnx_sha256 no es una huella SHA-256 válida.")
    return encoded, MappingProxyType(normalized), role_labels, output_type, checksum


# Dense mini-networks only. Excluding shape-generating/control-flow/custom operators
# makes inferred static tensor bounds meaningful before native runtime allocation.
_ATTRIBUTES = {
    "Gemm": {"alpha", "beta", "transA", "transB"}, "MatMul": set(),
    "Add": set(), "Sub": set(), "Mul": set(), "Div": set(),
    "Relu": set(), "LeakyRelu": {"alpha"}, "Sigmoid": set(), "Tanh": set(),
    "Softmax": {"axis"}, "Identity": set(), "Clip": {"min", "max"},
    "Constant": {"value"},
}


def _shape_size(dims):
    if len(dims) > 2 or any(type(d) is not int or d <= 0 or d > 4096 for d in dims):
        raise MiniredError("unsafe_model", "El modelo debe usar tensores densos pequeños con dimensiones fijas.")
    size = math.prod(dims)
    if size > 4 * 1024 * 1024:
        raise MiniredError("unsafe_model", "El modelo supera el límite de memoria por tensor.")
    return size


def _validate_tensor(tensor):
    if tensor.data_location == TensorProto.EXTERNAL or tensor.external_data:
        raise MiniredError("unsafe_model", "El modelo debe incluir sus pesos; no se admiten archivos externos.")
    if tensor.data_type != TensorProto.FLOAT:
        raise MiniredError("unsafe_model", "Solo se admiten tensores float32.")
    count = _shape_size(list(tensor.dims))
    try:
        array = numpy_helper.to_array(tensor)
    except Exception as exc:
        raise MiniredError("invalid_model", "Los pesos ONNX no son válidos.") from exc
    if array.size != count or not np.isfinite(array).all():
        raise MiniredError("invalid_model", "El modelo contiene pesos no finitos.")
    return count


def _validate_graph(model, features, roles):
    if model.functions or model.training_info or len(model.opset_import) != 1:
        raise MiniredError("unsafe_model", "No se admiten funciones, entrenamiento ni dominios personalizados.")
    opset = model.opset_import[0]
    if opset.domain not in ("", "ai.onnx") or not 9 <= opset.version <= 25:
        raise MiniredError("unsafe_model", "La versión o el dominio ONNX no es compatible.")
    graph = model.graph
    if not 1 <= len(graph.node) <= 128 or graph.sparse_initializer or len(graph.input) != 1 or len(graph.output) != 1:
        raise MiniredError("unsafe_model", "Se requiere una mini red densa con una entrada y una salida.")
    if len(graph.initializer) > 256 or len(graph.value_info) > 512:
        raise MiniredError("unsafe_model", "El modelo contiene demasiados tensores.")
    budget = sum(_validate_tensor(tensor) for tensor in graph.initializer)
    for node in graph.node:
        if node.domain not in ("", "ai.onnx") or node.op_type not in _ATTRIBUTES:
            raise MiniredError("unsafe_model", "El modelo contiene un operador no admitido para mini redes densas.")
        if len(node.input) > 3 or len(node.output) != 1:
            raise MiniredError("unsafe_model", "El operador ONNX tiene una estructura no admitida.")
        for attr in node.attribute:
            if attr.name not in _ATTRIBUTES[node.op_type] or attr.type not in (onnx.AttributeProto.FLOAT, onnx.AttributeProto.INT, onnx.AttributeProto.TENSOR):
                raise MiniredError("unsafe_model", "El modelo contiene atributos no admitidos.")
            if attr.type == onnx.AttributeProto.TENSOR:
                budget += _validate_tensor(attr.t)
            if attr.type == onnx.AttributeProto.FLOAT and not math.isfinite(attr.f):
                raise MiniredError("unsafe_model", "El modelo contiene atributos no finitos.")
    # Check and infer only after excluding operators that allocate from tensor data.
    onnx.checker.check_model(model)
    inferred = onnx.shape_inference.infer_shapes(model, strict_mode=True, data_prop=False)
    shapes = {}
    for value in (*inferred.graph.input, *inferred.graph.output, *inferred.graph.value_info):
        tensor = value.type.tensor_type
        if tensor.elem_type != TensorProto.FLOAT or not tensor.HasField("shape") or any(not d.HasField("dim_value") for d in tensor.shape.dim):
            raise MiniredError("unsafe_model", "Todas las dimensiones de la mini red deben ser fijas y float32.")
        shape = [int(d.dim_value) for d in tensor.shape.dim]
        budget += _shape_size(shape)
        shapes[value.name] = shape
    for tensor in graph.initializer:
        shapes[tensor.name] = list(tensor.dims)
    if budget > 8 * 1024 * 1024:
        raise MiniredError("unsafe_model", "La mini red supera el presupuesto total de memoria.")
    if shapes.get(graph.input[0].name) != [1, features] or shapes.get(graph.output[0].name) != [1, roles]:
        raise MiniredError("dimension_mismatch", "Las dimensiones ONNX no coinciden con skills_map y roles_map.")
    if any(name not in shapes for node in graph.node for name in (*node.input, *node.output) if name):
        raise MiniredError("unsafe_model", "No fue posible limitar todas las dimensiones intermedias.")
    # Bound matrix multiplication CPU cost as well as allocated output dimensions.
    work = 0
    for node in graph.node:
        if node.op_type in ("Gemm", "MatMul"):
            lhs, rhs = shapes[node.input[0]], shapes[node.input[1]]
            work += math.prod(lhs) * max(rhs)
    if work > 32 * 1024 * 1024:
        raise MiniredError("unsafe_model", "La mini red supera el presupuesto de cálculo.")


@dataclass(frozen=True)
class Bundle:
    version: str
    model_bytes: bytes
    metadata_json: str
    skills: object
    roles: tuple
    output_type: str
    session: object
    input_name: str

    def predict(self, skills):
        normalized = normalize_skills(skills)
        known = [name for name in normalized if name in self.skills]
        unknown = [name for name in normalized if name not in self.skills]
        if not known:
            raise MiniredError("no_known_skills", "Ninguna skill coincide con el modelo activo.")
        vector = np.zeros((1, len(self.skills)), dtype=np.float32)
        for name in known:
            vector[0, self.skills[name]] = 1.0
        probabilities = self._probabilities(vector)
        index = int(np.argmax(probabilities))
        confidence = float(probabilities[index])
        return {
            "version": self.version, "rol_recomendado": self.roles[index],
            "afinidad": confidence, "porcentaje_afinidad": confidence * 100,
            "skills_reconocidas": known, "skills_desconocidas": unknown,
            "scores": [{"rol": role, "afinidad": float(probabilities[i])} for i, role in enumerate(self.roles)],
            "predicted_role": self.roles[index], "predicted_index": index,
            "confidence": confidence, "vector": vector[0].tolist(),
            "probabilities": {role: float(probabilities[i]) for i, role in enumerate(self.roles)},
        }

    def _probabilities(self, vector):
        try:
            output = self.session.run(None, {self.input_name: vector})[0]
        except Exception as exc:
            raise MiniredError("inference_failed", "No se pudo ejecutar la mini red.", 503) from exc
        if output.shape != (1, len(self.roles)) or not np.isfinite(output).all():
            raise MiniredError("invalid_output", "La mini red produjo una salida no válida.")
        values = output[0].astype(np.float64)
        if self.output_type == "probabilities":
            if np.any(values < 0) or np.any(values > 1) or not np.isclose(values.sum(), 1.0, atol=1e-5):
                raise MiniredError("invalid_output", "La salida declarada como probabilidades no está normalizada.")
            return values / values.sum()
        values = np.exp(values - np.max(values))
        return values / values.sum()


def compile_bundle(model_bytes, metadata):
    if not isinstance(model_bytes, bytes) or not 1 <= len(model_bytes) <= MAX_MODEL_BYTES:
        raise MiniredError("model_too_large", "minired.onnx debe ocupar entre 1 byte y 8 MiB.", 413)
    encoded, skills, roles, output_type, checksum = validate_metadata(metadata)
    model_hash = hashlib.sha256(model_bytes).hexdigest()
    if checksum is not None and checksum != model_hash:
        raise MiniredError("checksum_mismatch", "La huella ONNX no coincide con metadata.json.")
    version = hashlib.sha256(model_bytes + b"\0" + encoded.encode("utf-8")).hexdigest()
    try:
        model = onnx.load_model_from_string(model_bytes)
        _validate_graph(model, len(skills), len(roles))
        options = ort.SessionOptions()
        options.intra_op_num_threads = 1
        options.inter_op_num_threads = 1
        options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_BASIC
        options.log_severity_level = 4
        session = ort.InferenceSession(model_bytes, sess_options=options, providers=["CPUExecutionProvider"])
    except MiniredError:
        raise
    except Exception as exc:
        raise MiniredError("invalid_model", "El archivo ONNX no es compatible con la mini red.") from exc
    bundle = Bundle(version, model_bytes, encoded, skills, roles, output_type, session, session.get_inputs()[0].name)
    bundle._probabilities(np.zeros((1, len(skills)), dtype=np.float32))
    return bundle


class Runtime:
    """The database chooses the active pair; each request keeps one full snapshot."""

    def __init__(self, store, cache_size=16):
        self.store = store
        self.cache_size = cache_size
        self._cache = OrderedDict()
        self._lock = threading.RLock()

    def snapshot(self, owner):
        # A full row avoids a version/data race between two SELECT statements.
        row = self.store.active(owner)
        if row is None:
            return None, None
        with self._lock:
            cached = self._cache.get(owner)
            if cached is not None and cached.version == row["version"]:
                self._cache.move_to_end(owner)
                return cached, row["updated_at"]
            bundle = compile_bundle(bytes(row["model"]), row["metadata"])
            if bundle.version != row["version"]:
                raise MiniredError("stored_pair_invalid", "El paquete almacenado no pudo verificarse.", 503)
            self._cache[owner] = bundle
            self._cache.move_to_end(owner)
            while len(self._cache) > self.cache_size:
                self._cache.popitem(last=False)
            return bundle, row["updated_at"]

    def publish(self, owner, model_bytes, metadata, origin="subida", source_model=None):
        candidate = compile_bundle(model_bytes, metadata)
        self.store.publish(owner, candidate, origin, source_model)
        # Re-read after commit: a concurrent publisher may already have superseded us.
        return self.status(owner)

    def status(self, owner):
        bundle, updated_at = self.snapshot(owner)
        if bundle is None:
            return {"ok": True, "active": False, "version": None, "skills_count": 0, "roles_count": 0, "roles": [], "updated_at": None}
        return {"ok": True, "active": True, "version": bundle.version, "skills_count": len(bundle.skills), "roles_count": len(bundle.roles), "roles": list(bundle.roles), "updated_at": updated_at.isoformat()}

    def require_active(self, owner):
        bundle, _ = self.snapshot(owner)
        if bundle is None:
            raise MiniredError("no_active_model", "Publica primero minired.onnx y metadata.json.", 409)
        return bundle

    def predict(self, owner, skills):
        bundle = self.require_active(owner)
        result = bundle.predict(skills)
        prediction_id = self.store.prediction(owner, bundle, result)
        return {"ok": True, "prediction_id": prediction_id, **result}

    def feedback(self, owner, prediction_id, skills, role):
        role = label(role, 200)
        if prediction_id is not None:
            observation_id = self.store.feedback_prediction(owner, prediction_id, role)
        else:
            bundle = self.require_active(owner)
            normalized = normalize_skills(skills)
            if role not in bundle.roles:
                raise MiniredError("unknown_role", "El rol no pertenece al modelo activo.")
            observation_id = self.store.feedback_profile(owner, bundle.version, normalized, role)
        return {"ok": True, "observation_id": observation_id}
