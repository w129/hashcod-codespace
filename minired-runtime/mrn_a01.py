"""mrn A-01: Miniredes Neuronales Receptoras.

Implements the topology from the mrn A-01 manual: 9 fixed cartesian nodes, 4
input-initialization edges and 21 transport edges converging on two central
receptors (R_SUP, R_INF). Training is a hand-written reverse-mode tape over
plain NumPy (no torch dependency in this runtime's requirements.txt). Export
builds the ONNX graph directly with onnx.helper using only the operators
engine.py's validator whitelists (Gemm, MatMul, Tanh) -- torch.onnx.export of
the manual's original indexing/torch.cat forward pass would emit Concat/Slice,
which that validator rejects outright.

engine.py also requires exactly one graph input/output of shape [1, features].
The manual's model takes two inputs (skills x, behavior scalar a); here the
behavior scalar's contribution (W_a . a) is folded into the bias at a fixed
value (the mean "comportamiento_a" across the trained roles) before export, so
the served model keeps the single multi-hot skills input the rest of this
runtime (Bundle.predict, the Fabrica UI) already uses. This is recorded in the
exported metadata rather than silently dropped.
"""

import hashlib
import math

import numpy as np
import onnx
from onnx import TensorProto, helper

from engine import MiniredError, label, skill_name

SCALE = 12.0

COORDS = {
    "R_SUP": (6.0, 10.0),
    "R_INF": (6.0, 4.0),
    "N_IZQ_SUP": (2.0, 10.0),
    "N_IZQ_INT": (2.5, 9.0),
    "N_DER_SUP": (9.5, 10.0),
    "N_DER_MED": (9.0, 6.0),
    "N_IZQ_INF": (2.0, 3.0),
    "N_IZQ_BASE": (3.0, 3.0),
    "N_SUR_BASE": (7.5, 1.0),
}
NODE_ORDER = list(COORDS.keys())
NODE_INDEX = {name: i for i, name in enumerate(NODE_ORDER)}
NUM_NODES = len(NODE_ORDER)

PHASES_ENTRADA = [
    ("N_IZQ_INF", "R_SUP"),
    ("R_SUP", "N_DER_MED"),
    ("N_DER_MED", "R_SUP"),
    ("R_SUP", "R_INF"),
]

PHASES_TRANSPORTE = [
    ("N_IZQ_SUP", "R_SUP"), ("R_SUP", "N_DER_SUP"), ("N_DER_SUP", "N_DER_MED"),
    ("N_DER_MED", "R_SUP"), ("N_DER_MED", "R_INF"), ("N_IZQ_SUP", "N_IZQ_INF"),
    ("N_IZQ_INT", "R_INF"), ("N_IZQ_INF", "R_SUP"), ("R_SUP", "R_INF"),
    ("N_IZQ_INF", "R_INF"), ("N_IZQ_BASE", "R_INF"), ("R_INF", "N_SUR_BASE"),
    ("N_SUR_BASE", "N_IZQ_INF"), ("R_INF", "R_SUP"), ("R_SUP", "N_IZQ_INT"),
    ("N_IZQ_INT", "N_IZQ_INF"), ("N_IZQ_INF", "N_IZQ_BASE"), ("N_IZQ_BASE", "R_SUP"),
    ("R_INF", "N_DER_MED"), ("N_SUR_BASE", "R_INF"), ("N_IZQ_SUP", "R_INF"),
]

RECEPTORS = ("R_SUP", "R_INF")
HIDDEN_UNITS = 16
MAX_ROLES_A01 = 24
MAX_SKILLS_PER_ROLE = 25
MAX_TOTAL_SKILLS = 120
MAX_EPOCHS = 600


def _kinematic(orig, dest):
    x1, y1 = COORDS[orig]
    x2, y2 = COORDS[dest]
    dx, dy = (x2 - x1) / SCALE, (y2 - y1) / SCALE
    return np.array([dx, dy, math.hypot(dx, dy)], dtype=np.float64)


KINEMATICS_21 = [_kinematic(orig, dest) for orig, dest in PHASES_TRANSPORTE]


# ---------------------------------------------------------------------------
# Minimal reverse-mode autodiff tape (no torch). Only the ops this model needs.
# ---------------------------------------------------------------------------

class _Node:
    __slots__ = ("data", "grad", "_backward", "_parents")

    def __init__(self, data, parents=(), backward=None):
        self.data = np.asarray(data, dtype=np.float64)
        self.grad = np.zeros_like(self.data)
        self._parents = parents
        self._backward = backward


class Tape:
    def __init__(self):
        self.nodes = []

    def leaf(self, data):
        node = _Node(data)
        self.nodes.append(node)
        return node

    def _push(self, data, parents, backward):
        node = _Node(data, parents, backward)
        self.nodes.append(node)
        return node

    @staticmethod
    def _unbroadcast(grad, shape):
        while grad.ndim > len(shape):
            grad = grad.sum(axis=0)
        for axis, size in enumerate(shape):
            if size == 1 and grad.shape[axis] != 1:
                grad = grad.sum(axis=axis, keepdims=True)
        return grad.reshape(shape)

    def add(self, a, b):
        out = self._push(a.data + b.data, (a, b), None)

        def backward(g):
            a.grad += self._unbroadcast(g, a.data.shape)
            b.grad += self._unbroadcast(g, b.data.shape)
        out._backward = backward
        return out

    def sub(self, a, b):
        out = self._push(a.data - b.data, (a, b), None)

        def backward(g):
            a.grad += self._unbroadcast(g, a.data.shape)
            b.grad += self._unbroadcast(-g, b.data.shape)
        out._backward = backward
        return out

    def mul(self, a, b):
        out = self._push(a.data * b.data, (a, b), None)

        def backward(g):
            a.grad += self._unbroadcast(g * b.data, a.data.shape)
            b.grad += self._unbroadcast(g * a.data, b.data.shape)
        out._backward = backward
        return out

    def matmul(self, a, b):
        out = self._push(a.data @ b.data, (a, b), None)

        def backward(g):
            a.grad += g @ b.data.T
            b.grad += a.data.T @ g
        out._backward = backward
        return out

    def tanh(self, a):
        value = np.tanh(a.data)
        out = self._push(value, (a,), None)

        def backward(g):
            a.grad += g * (1.0 - value * value)
        out._backward = backward
        return out

    def sigmoid(self, a):
        value = 1.0 / (1.0 + np.exp(-a.data))
        out = self._push(value, (a,), None)

        def backward(g):
            a.grad += g * value * (1.0 - value)
        out._backward = backward
        return out

    def pick(self, a, index):
        """a[index] as a (1, 1) node that keeps its gradient (MRN A-02: the gates of the 25 connections learn)."""
        out = self._push(a.data[index].reshape(1, 1), (a,), None)

        def backward(g):
            a.grad[index] += float(np.sum(g))
        out._backward = backward
        return out

    def mean(self, a):
        out = self._push(np.mean(a.data), (a,), None)

        def backward(g):
            a.grad += np.full_like(a.data, g / a.data.size)
        out._backward = backward
        return out

    def concat_cols(self, parts):
        data = np.concatenate([p.data for p in parts], axis=1)
        out = self._push(data, tuple(parts), None)

        def backward(g):
            offset = 0
            for part in parts:
                width = part.data.shape[1]
                part.grad += g[:, offset:offset + width]
                offset += width
        out._backward = backward
        return out

    def softmax_cross_entropy(self, logits, y_idx):
        data = logits.data
        shifted = data - data.max(axis=1, keepdims=True)
        exp = np.exp(shifted)
        probs = exp / exp.sum(axis=1, keepdims=True)
        n = data.shape[0]
        loss_value = -np.mean(np.log(np.clip(probs[np.arange(n), y_idx], 1e-12, None)))
        out = self._push(loss_value, (logits,), None)

        def backward(g):
            grad = probs.copy()
            grad[np.arange(n), y_idx] -= 1.0
            grad /= n
            logits.grad += grad * g
        out._backward = backward
        return out, probs

    def backward(self, root):
        root.grad = np.ones_like(root.data)
        for node in reversed(self.nodes):
            if node._backward is not None and np.any(node.grad):
                node._backward(node.grad)


# ---------------------------------------------------------------------------
# Data vectorization (roles/skills YAML-shaped dict -> training arrays).
# ---------------------------------------------------------------------------

def vectorize(roles_skills):
    roles_data = roles_skills.get("roles")
    if not isinstance(roles_data, list) or not 2 <= len(roles_data) <= MAX_ROLES_A01:
        raise MiniredError("invalid_roles", "Define entre 2 y 64 roles con sus skills.")
    all_skills = set()
    normalized_roles = []
    for role in roles_data:
        if not isinstance(role, dict):
            raise MiniredError("invalid_roles", "Cada rol debe ser un objeto con nombre y skills.")
        name = label(role.get("nombre", ""), 200)
        skills_list = role.get("skills")
        if not isinstance(skills_list, list) or not 1 <= len(skills_list) <= MAX_SKILLS_PER_ROLE:
            raise MiniredError("invalid_roles", f"El rol '{name}' debe tener entre 1 y {MAX_SKILLS_PER_ROLE} skills.")
        normalized_skills = sorted({skill_name(s) for s in skills_list})
        behavior = role.get("comportamiento_a", 0.5)
        if not isinstance(behavior, (int, float)) or not 0.0 <= float(behavior) <= 1.0:
            raise MiniredError("invalid_roles", f"comportamiento_a del rol '{name}' debe estar entre 0 y 1.")
        all_skills.update(normalized_skills)
        normalized_roles.append({"nombre": name, "skills": normalized_skills, "comportamiento_a": float(behavior)})
    names = [r["nombre"] for r in normalized_roles]
    if len(set(names)) != len(names):
        raise MiniredError("invalid_roles", "Los nombres de rol deben ser únicos.")
    if len(all_skills) > MAX_TOTAL_SKILLS:
        raise MiniredError("invalid_roles", f"El conjunto total de skills supera el límite de {MAX_TOTAL_SKILLS}.")
    skills_sorted = sorted(all_skills)
    skills_map = {skill: index for index, skill in enumerate(skills_sorted)}
    roles_map = {str(index): role["nombre"] for index, role in enumerate(normalized_roles)}
    num_skills, num_roles = len(skills_sorted), len(normalized_roles)

    X, A, Y = [], [], []
    for role_index, role in enumerate(normalized_roles):
        base = np.zeros(num_skills, dtype=np.float64)
        for skill in role["skills"]:
            base[skills_map[skill]] = 1.0
        behavior = role["comportamiento_a"]
        X.append(base.copy())
        A.append(behavior)
        Y.append(role_index)
        for skill_index in np.flatnonzero(base):
            partial = base.copy()
            partial[skill_index] = 0.0
            X.append(partial)
            A.append(max(0.1, min(1.0, behavior - 0.05)))
            Y.append(role_index)
    return (
        np.array(X, dtype=np.float64), np.array(A, dtype=np.float64).reshape(-1, 1),
        np.array(Y, dtype=np.int64), skills_map, roles_map, normalized_roles,
    )


# ---------------------------------------------------------------------------
# Training forward pass (list-of-columns, mirrors the manual's PyTorch code).
# ---------------------------------------------------------------------------

def _init_params(num_skills, num_roles, rng):
    scale_x = 1.0 / math.sqrt(max(num_skills, 1))
    return {
        "Wx": rng.normal(0, scale_x, (num_skills, NUM_NODES)),
        "Wa": rng.normal(0, 0.3, (1, NUM_NODES)),
        "b": np.zeros((1, NUM_NODES)),
        "logits4": np.zeros(4),
        "logits21": np.zeros(21),
        "W1": rng.normal(0, 1.0 / math.sqrt(6), (6, HIDDEN_UNITS)),
        "b1": np.zeros((1, HIDDEN_UNITS)),
        "W2": rng.normal(0, 1.0 / math.sqrt(HIDDEN_UNITS), (HIDDEN_UNITS, num_roles)),
        "b2": np.zeros((1, num_roles)),
    }


def _forward_tape(tape, leaves, X, A):
    batch = X.shape[0]
    xw = tape.matmul(tape.leaf(X), leaves["Wx"])
    aw = tape.matmul(tape.leaf(A), leaves["Wa"])
    h0 = tape.tanh(tape.add(tape.add(xw, aw), leaves["b"]))
    estados = [None] * NUM_NODES
    for i in range(NUM_NODES):
        estados[i] = tape.matmul(h0, tape.leaf(_onehot_col(i)))

    gammas4 = tape.sigmoid(leaves["logits4"])
    for idx, (orig, dest) in enumerate(PHASES_ENTRADA):
        i_o, i_d = NODE_INDEX[orig], NODE_INDEX[dest]
        # A-01 rebuilt each gate as a new leaf (tape.leaf(gammas.data[...])), which cut its gradient: the 4 input gates never
        # learned and the 21 transport gates only felt the L1 term. A-02 keeps the gradient of all 25 connections.
        gamma = tape.pick(gammas4, idx)
        flow = tape.mul(estados[i_o], gamma)
        estados[i_d] = tape.tanh(tape.add(estados[i_d], flow))

    gammas21 = tape.sigmoid(leaves["logits21"])
    memoria = {name: tape.leaf(np.zeros((batch, 3))) for name in RECEPTORS}
    for idx, (orig, dest) in enumerate(PHASES_TRANSPORTE):
        i_o, i_d = NODE_INDEX[orig], NODE_INDEX[dest]
        gamma = tape.pick(gammas21, idx)
        flow = tape.mul(estados[i_o], gamma)
        vecmov = tape.leaf(np.tile(KINEMATICS_21[idx].reshape(1, 3), (batch, 1)))
        flow_dist = tape.mul(flow, tape.leaf(np.full((batch, 1), KINEMATICS_21[idx][2])))
        estados[i_d] = tape.tanh(tape.add(estados[i_d], flow_dist))
        registro = tape.mul(flow, vecmov)
        if dest in memoria:
            memoria[dest] = tape.add(memoria[dest], registro)

    vector_receptores = tape.concat_cols([memoria["R_SUP"], memoria["R_INF"]])
    h1 = tape.tanh(tape.add(tape.matmul(vector_receptores, leaves["W1"]), leaves["b1"]))
    logits = tape.add(tape.matmul(h1, leaves["W2"]), leaves["b2"])
    return logits, gammas21


def _onehot_col(index):
    column = np.zeros((NUM_NODES, 1))
    column[index, 0] = 1.0
    return column


def train(roles_skills, epochs=400, lr=0.02, l1_coef=0.001, seed=0):
    if not isinstance(epochs, int) or not 10 <= epochs <= MAX_EPOCHS:
        raise MiniredError("invalid_training", "epocas debe ser un entero entre 10 y 4000.")
    X, A, Y, skills_map, roles_map, roles_data = vectorize(roles_skills)
    num_skills, num_roles = len(skills_map), len(roles_map)
    rng = np.random.default_rng(seed)
    params = _init_params(num_skills, num_roles, rng)
    moments = {key: {"m": np.zeros_like(value), "v": np.zeros_like(value)} for key, value in params.items()}
    beta1, beta2, eps = 0.9, 0.999, 1e-8
    history = []
    for step in range(1, epochs + 1):
        tape = Tape()
        leaves = {key: tape.leaf(value) for key, value in params.items()}
        logits, gammas21 = _forward_tape(tape, leaves, X, A)
        loss_ce, probs = tape.softmax_cross_entropy(logits, Y)
        loss_reg = tape.mul(tape.mean(gammas21), tape.leaf(np.array(l1_coef)))
        loss = tape.add(loss_ce, loss_reg)
        tape.backward(loss)
        for key, leaf in leaves.items():
            grad = leaf.grad
            state = moments[key]
            state["m"] = beta1 * state["m"] + (1 - beta1) * grad
            state["v"] = beta2 * state["v"] + (1 - beta2) * (grad * grad)
            m_hat = state["m"] / (1 - beta1 ** step)
            v_hat = state["v"] / (1 - beta2 ** step)
            params[key] = params[key] - lr * m_hat / (np.sqrt(v_hat) + eps)
        if step % max(1, epochs // 10) == 0 or step == epochs:
            accuracy = float(np.mean(np.argmax(probs, axis=1) == Y))
            history.append({"epoca": step, "perdida": float(loss.data), "precision": accuracy})
    behavior_values = np.array([role["comportamiento_a"] for role in roles_data])
    a_fixed = float(np.mean(behavior_values))
    return {
        "params": params, "skills_map": skills_map, "roles_map": roles_map,
        "roles_data": roles_data, "history": history, "a_fixed": a_fixed,
        "num_skills": num_skills, "num_roles": num_roles,
    }


def audit_dedication(params):
    gammas4 = 1.0 / (1.0 + np.exp(-params["logits4"]))
    gammas21 = 1.0 / (1.0 + np.exp(-params["logits21"]))
    entrada = [
        {"fase": idx + 1, "origen": orig, "destino": dest, "dedicacion": float(gammas4[idx])}
        for idx, (orig, dest) in enumerate(PHASES_ENTRADA)
    ]
    transporte = [
        {
            "fase": idx + 1, "origen": orig, "destino": dest, "dedicacion": float(gammas21[idx]),
            "receptor": dest in RECEPTORS,
        }
        for idx, (orig, dest) in enumerate(PHASES_TRANSPORTE)
    ]
    return {"fases_entrada": entrada, "fases_transporte": transporte}


# ---------------------------------------------------------------------------
# Pure-NumPy inference forward (no autodiff), used to cross-check the export.
# ---------------------------------------------------------------------------

def forward_numpy(params, x_vector, a_scalar):
    x_vector = np.asarray(x_vector, dtype=np.float64).reshape(1, -1)
    a_scalar = np.asarray([[a_scalar]], dtype=np.float64)
    h0 = np.tanh(x_vector @ params["Wx"] + a_scalar @ params["Wa"] + params["b"])
    estados = [h0[:, i:i + 1] for i in range(NUM_NODES)]
    gammas4 = 1.0 / (1.0 + np.exp(-params["logits4"]))
    for idx, (orig, dest) in enumerate(PHASES_ENTRADA):
        i_o, i_d = NODE_INDEX[orig], NODE_INDEX[dest]
        estados[i_d] = np.tanh(estados[i_d] + estados[i_o] * gammas4[idx])
    gammas21 = 1.0 / (1.0 + np.exp(-params["logits21"]))
    memoria = {name: np.zeros((1, 3)) for name in RECEPTORS}
    for idx, (orig, dest) in enumerate(PHASES_TRANSPORTE):
        i_o, i_d = NODE_INDEX[orig], NODE_INDEX[dest]
        flow = estados[i_o] * gammas21[idx]
        vecmov = KINEMATICS_21[idx]
        estados[i_d] = np.tanh(estados[i_d] + flow * vecmov[2])
        if dest in memoria:
            memoria[dest] = memoria[dest] + flow * vecmov.reshape(1, 3)
    vector_receptores = np.concatenate([memoria["R_SUP"], memoria["R_INF"]], axis=1)
    h1 = np.tanh(vector_receptores @ params["W1"] + params["b1"])
    logits = h1 @ params["W2"] + params["b2"]
    return logits[0]


# ---------------------------------------------------------------------------
# ONNX export: hand-built graph using only Gemm / MatMul / Tanh (whitelisted).
# ---------------------------------------------------------------------------

class _GraphBuilder:
    def __init__(self):
        self.nodes = []
        self.initializers = []
        self._counter = 0

    def _name(self, prefix):
        self._counter += 1
        return f"{prefix}_{self._counter}"

    def constant(self, prefix, array):
        array = np.asarray(array, dtype=np.float32)
        name = self._name(prefix)
        self.initializers.append(helper.make_tensor(name, TensorProto.FLOAT, list(array.shape), array.flatten().tolist()))
        return name

    def matmul(self, prefix, a, b):
        out = self._name(prefix)
        self.nodes.append(helper.make_node("MatMul", [a, b], [out]))
        return out

    def gemm(self, prefix, a, b, c):
        out = self._name(prefix)
        self.nodes.append(helper.make_node("Gemm", [a, b, c], [out]))
        return out

    def tanh(self, prefix, a):
        out = self._name(prefix)
        self.nodes.append(helper.make_node("Tanh", [a], [out]))
        return out


def export_onnx(params, num_skills, num_roles, a_fixed):
    gammas4 = 1.0 / (1.0 + np.exp(-params["logits4"]))
    gammas21 = 1.0 / (1.0 + np.exp(-params["logits21"]))
    graph = _GraphBuilder()
    input_name = "x_skills"

    bias_effective = params["b"] + a_fixed * params["Wa"]
    wx_name = graph.constant("Wx", params["Wx"])
    bias_name = graph.constant("bias0", bias_effective)
    h0_pre = graph.gemm("h0_pre", input_name, wx_name, bias_name)
    h0 = graph.tanh("h0", h0_pre)

    node_tensor = {}
    for name in NODE_ORDER:
        selector = graph.constant(f"sel_{name}", _onehot_col(NODE_INDEX[name]))
        node_tensor[name] = graph.matmul(f"col_{name}", h0, selector)

    for idx, (orig, dest) in enumerate(PHASES_ENTRADA):
        gamma_matrix = graph.constant(f"gamma4_{idx}", np.array([[gammas4[idx]]]))
        node_tensor[dest] = graph.tanh(
            f"ent{idx}_val",
            graph.gemm(f"ent{idx}_pre", node_tensor[orig], gamma_matrix, node_tensor[dest]),
        )

    memoria = {
        name: graph.constant(f"mem0_{name}", np.zeros((1, 3))) for name in RECEPTORS
    }
    select_dist = graph.constant("select_dist", np.array([[0.0], [1.0]]))
    for idx, (orig, dest) in enumerate(PHASES_TRANSPORTE):
        gamma = float(gammas21[idx])
        distance = float(KINEMATICS_21[idx][2])
        coeffs = graph.constant(f"coeffs_{idx}", np.array([[gamma, gamma * distance]]))
        stacked = graph.matmul(f"stacked_{idx}", node_tensor[orig], coeffs)
        sum_pre = graph.gemm(f"sum_{idx}", stacked, select_dist, node_tensor[dest])
        node_tensor[dest] = graph.tanh(f"val_{idx}", sum_pre)
        if dest in memoria:
            vecmov_row = np.zeros((2, 3))
            vecmov_row[0, :] = KINEMATICS_21[idx]
            vecmov_proj = graph.constant(f"vecmov_{idx}", vecmov_row)
            memoria[dest] = graph.gemm(f"mem_{idx}", stacked, vecmov_proj, memoria[dest])

    p_sup = np.zeros((3, 6))
    p_sup[:, :3] = np.eye(3)
    p_inf = np.zeros((3, 6))
    p_inf[:, 3:] = np.eye(3)
    p_sup_name = graph.constant("p_sup", p_sup)
    p_inf_name = graph.constant("p_inf", p_inf)
    inf_term = graph.matmul("inf_term", memoria["R_INF"], p_inf_name)
    vector_receptores = graph.gemm("vector_receptores", memoria["R_SUP"], p_sup_name, inf_term)

    w1_name = graph.constant("W1", params["W1"])
    b1_name = graph.constant("b1", params["b1"])
    hidden_pre = graph.gemm("hidden_pre", vector_receptores, w1_name, b1_name)
    hidden = graph.tanh("hidden", hidden_pre)

    w2_name = graph.constant("W2", params["W2"])
    b2_name = graph.constant("b2", params["b2"])
    output_name = "logits_roles"
    graph.nodes.append(helper.make_node("Gemm", [hidden, w2_name, b2_name], [output_name]))

    graph_def = helper.make_graph(
        graph.nodes,
        "mrn_a01",
        [helper.make_tensor_value_info(input_name, TensorProto.FLOAT, [1, num_skills])],
        [helper.make_tensor_value_info(output_name, TensorProto.FLOAT, [1, num_roles])],
        initializer=graph.initializers,
    )
    model = helper.make_model(graph_def, opset_imports=[helper.make_opsetid("", 17)], ir_version=9)
    model.producer_name = "hashcod-mrn-a01"
    onnx.checker.check_model(model)
    return model.SerializeToString()


def verify_export(onnx_bytes, params, skills_map, roles_data, a_fixed):
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.log_severity_level = 4
    session = ort.InferenceSession(onnx_bytes, sess_options=options, providers=["CPUExecutionProvider"])
    input_name = session.get_inputs()[0].name
    num_skills = len(skills_map)
    for role in roles_data:
        vector = np.zeros((1, num_skills), dtype=np.float32)
        for skill in role["skills"]:
            vector[0, skills_map[skill]] = 1.0
        expected = forward_numpy(params, vector[0], a_fixed)
        actual = session.run(None, {input_name: vector})[0][0]
        if not np.allclose(expected, actual, atol=1e-3, rtol=1e-3):
            raise MiniredError("export_mismatch", "La exportación ONNX no coincide con el entrenamiento numérico.", 500)


def build_mrn_a01(roles_skills, epochs=400, lr=0.02, seed=0):
    result = train(roles_skills, epochs=epochs, lr=lr, seed=seed)
    params, skills_map, roles_map = result["params"], result["skills_map"], result["roles_map"]
    num_skills, num_roles, a_fixed = result["num_skills"], result["num_roles"], result["a_fixed"]
    onnx_bytes = export_onnx(params, num_skills, num_roles, a_fixed)
    verify_export(onnx_bytes, params, skills_map, result["roles_data"], a_fixed)
    audit = audit_dedication(params)
    metadata = {
        "red_nombre": roles_skills.get("red_config", {}).get("nombre", "MRN A-02 Receptora"),
        "arquitectura": "MRN A-02",
        "arquitectura_nota": "Topología A-01 (9 nodos, 4 + 21 conexiones, 2 receptores) con gradiente en las 25 puertas (corrección A-02).",
        "precision_entrenamiento": result["history"][-1]["precision"] if result["history"] else None,
        "skills_map": skills_map,
        "roles_map": roles_map,
        "output_type": "logits",
        "vector_system": {
            "skill_space_dim": num_skills, "num_roles": num_roles,
            "onnx_sha256": hashlib.sha256(onnx_bytes).hexdigest(),
            "topologia": "mrn_a02", "comportamiento_a_fixed": a_fixed,
            "comportamiento_a_nota": "W_a se evalúa en el a medio de los roles entrenados; el modelo servido solo recibe skills.",
        },
    }
    return onnx_bytes, metadata, audit, result["history"]
