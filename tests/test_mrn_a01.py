"""Real training + real ONNX export tests for the mrn A-01 topology.

No mocking: trains with the hand-written NumPy autodiff tape, exports via
onnx.helper, and validates the result through engine.py's actual strict
ONNX validator (the same one the production hosting path uses) plus a
numeric cross-check against onnxruntime.
"""

from pathlib import Path
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "minired-runtime"))
import mrn_a01  # noqa: E402
from engine import MiniredError, compile_bundle  # noqa: E402

ROLES_SKILLS = {
    "roles": [
        {"nombre": "Arquitecto Cloud", "comportamiento_a": 0.85, "skills": ["python", "docker", "aws", "terraform"]},
        {"nombre": "Ingeniero de Redes Neuronales", "comportamiento_a": 0.95, "skills": ["python", "pytorch", "onnx", "matematicas"]},
        {"nombre": "Desarrollador Fullstack", "comportamiento_a": 0.50, "skills": ["javascript", "react", "python", "sql"]},
    ],
}


class TopologyTests(unittest.TestCase):
    def test_counts_match_manual(self):
        self.assertEqual(mrn_a01.NUM_NODES, 9)
        self.assertEqual(len(mrn_a01.PHASES_ENTRADA), 4)
        self.assertEqual(len(mrn_a01.PHASES_TRANSPORTE), 21)
        self.assertEqual(set(mrn_a01.NODE_ORDER), {
            "R_SUP", "R_INF", "N_IZQ_SUP", "N_IZQ_INT", "N_DER_SUP",
            "N_DER_MED", "N_IZQ_INF", "N_IZQ_BASE", "N_SUR_BASE",
        })

    def test_kinematic_vector_matches_formula(self):
        vector = mrn_a01._kinematic("N_IZQ_SUP", "R_SUP")
        x1, y1 = mrn_a01.COORDS["N_IZQ_SUP"]
        x2, y2 = mrn_a01.COORDS["R_SUP"]
        dx, dy = (x2 - x1) / 12.0, (y2 - y1) / 12.0
        self.assertTrue(np.allclose(vector, [dx, dy, np.hypot(dx, dy)]))


class VectorizeTests(unittest.TestCase):
    def test_builds_sorted_skills_and_augments(self):
        X, A, Y, skills_map, roles_map, roles_data = mrn_a01.vectorize(ROLES_SKILLS)
        self.assertEqual(list(skills_map.values()), sorted(skills_map.values()))
        self.assertEqual(len(roles_map), 3)
        # One exact sample per role plus one "drop one skill" sample per skill in that role.
        expected_rows = sum(1 + len(role["skills"]) for role in ROLES_SKILLS["roles"])
        self.assertEqual(X.shape[0], expected_rows)
        self.assertEqual(X.shape[1], len(skills_map))

    def test_rejects_malformed_roles(self):
        with self.assertRaises(MiniredError):
            mrn_a01.vectorize({"roles": [{"nombre": "Solo"}]})
        with self.assertRaises(MiniredError):
            mrn_a01.vectorize({"roles": [{"nombre": "A", "skills": ["x"]}]})  # needs >= 2 roles
        with self.assertRaises(MiniredError):
            mrn_a01.vectorize({"roles": [
                {"nombre": "Dup", "skills": ["x"]}, {"nombre": "Dup", "skills": ["y"]},
            ]})


class TrainAndExportTests(unittest.TestCase):
    def test_build_mrn_a01_end_to_end(self):
        onnx_bytes, metadata, audit, history = mrn_a01.build_mrn_a01(ROLES_SKILLS, epochs=250, seed=1)
        self.assertGreater(len(onnx_bytes), 0)
        self.assertEqual(len(audit["fases_entrada"]), 4)
        self.assertEqual(len(audit["fases_transporte"]), 21)
        self.assertGreater(history[-1]["precision"], 0.9)
        bundle = compile_bundle(onnx_bytes, metadata)
        self.assertEqual(len(bundle.roles), 3)
        for role in ROLES_SKILLS["roles"]:
            result = bundle.predict(role["skills"])
            self.assertEqual(result["rol_recomendado"], role["nombre"])
            self.assertGreater(result["afinidad"], 0.5)

    def test_export_node_budget_within_engine_limits(self):
        import onnx as onnx_module
        onnx_bytes, _metadata, _audit, _history = mrn_a01.build_mrn_a01(ROLES_SKILLS, epochs=50, seed=2)
        model = onnx_module.load_model_from_string(onnx_bytes)
        self.assertLessEqual(len(model.graph.node), 128)
        self.assertLessEqual(len(model.graph.initializer), 256)
        allowed = {"Gemm", "MatMul", "Tanh"}
        self.assertTrue(all(node.op_type in allowed for node in model.graph.node))

    def test_single_input_output_matches_engine_contract(self):
        import onnx as onnx_module
        onnx_bytes, metadata, _audit, _history = mrn_a01.build_mrn_a01(ROLES_SKILLS, epochs=50, seed=3)
        model = onnx_module.load_model_from_string(onnx_bytes)
        self.assertEqual(len(model.graph.input), 1)
        self.assertEqual(len(model.graph.output), 1)
        features = len(metadata["skills_map"])
        self.assertEqual([d.dim_value for d in model.graph.input[0].type.tensor_type.shape.dim], [1, features])

    def test_rejects_too_many_epochs(self):
        with self.assertRaises(MiniredError):
            mrn_a01.train(ROLES_SKILLS, epochs=mrn_a01.MAX_EPOCHS + 1)

    def test_rejects_too_many_roles(self):
        huge = {"roles": [
            {"nombre": f"Rol {i}", "skills": ["x"]} for i in range(mrn_a01.MAX_ROLES_A01 + 1)
        ]}
        with self.assertRaises(MiniredError):
            mrn_a01.vectorize(huge)

    def test_forward_numpy_matches_exported_onnxruntime_graph(self):
        import onnxruntime as ort
        result = mrn_a01.train(ROLES_SKILLS, epochs=120, seed=4)
        onnx_bytes = mrn_a01.export_onnx(result["params"], result["num_skills"], result["num_roles"], result["a_fixed"])
        session = ort.InferenceSession(onnx_bytes, providers=["CPUExecutionProvider"])
        input_name = session.get_inputs()[0].name
        rng = np.random.default_rng(5)
        for _ in range(5):
            vector = (rng.random((1, result["num_skills"])) > 0.5).astype(np.float32)
            expected = mrn_a01.forward_numpy(result["params"], vector[0], result["a_fixed"])
            actual = session.run(None, {input_name: vector})[0][0]
            self.assertTrue(np.allclose(expected, actual, atol=1e-3, rtol=1e-3))


if __name__ == "__main__":
    unittest.main()
