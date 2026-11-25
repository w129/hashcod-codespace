"""Real ONNX tests; optional PostgreSQL tests use an explicitly named *_test DB."""

import base64
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from dataclasses import replace
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import sys
import threading
import unittest
from urllib.parse import urlparse
import uuid

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper
import yaml

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "minired-runtime"))
from app import create_app, export_page
from engine import MiniredError, Runtime, compile_bundle, normalize_skills
from store import Store
from fastapi.testclient import TestClient

OWNER = "11111111-1111-4111-8111-111111111111"
OTHER = "22222222-2222-4222-8222-222222222222"
KEY = "a" * 64


def model_pair(prefix="", probabilities=False):
    weights = np.array([[3.0, -2.0], [-2.0, 3.0]], dtype=np.float32)
    graph = helper.make_graph(
        [helper.make_node("Gemm", ["skills", "weights", "bias"], ["logits"])] +
        ([helper.make_node("Softmax", ["logits"], ["output"], axis=1)] if probabilities else []),
        "minired-test", [helper.make_tensor_value_info("skills", TensorProto.FLOAT, [1, 2])],
        [helper.make_tensor_value_info("output" if probabilities else "logits", TensorProto.FLOAT, [1, 2])],
        [numpy_helper.from_array(weights, "weights"), numpy_helper.from_array(np.zeros(2, dtype=np.float32), "bias")],
    )
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 17)], ir_version=9)
    metadata = {"skills_map": {"python": 0, "docker": 1}, "roles_map": {"0": prefix + "Analista", "1": prefix + "Cloud"}}
    if probabilities:
        metadata["output_type"] = "probabilities"
    return model.SerializeToString(), metadata


class FakeStore:
    def __init__(self):
        self.pairs, self.predictions, self.rows = {}, {}, []
        self.lock = threading.RLock()
        self.published = 0

    def ensure_schema(self):
        pass

    def active(self, owner):
        with self.lock:
            return deepcopy(self.pairs.get(owner))

    def publish(self, owner, bundle, origin="subida", source_model=None):
        with self.lock:
            self.pairs[owner] = {"version": bundle.version, "model": bundle.model_bytes, "metadata": json.loads(bundle.metadata_json), "updated_at": datetime.now(timezone.utc)}
            self.published += 1

    def prediction(self, owner, bundle, result):
        identifier = str(uuid.uuid4())
        with self.lock:
            self.predictions[owner, identifier] = (bundle, deepcopy(result))
        return identifier

    def feedback_prediction(self, owner, prediction_id, role):
        with self.lock:
            saved = self.predictions.get((owner, prediction_id))
            if saved is None:
                raise MiniredError("prediction_not_found", "No encontrada.", 404)
            bundle, result = saved
            if role not in bundle.roles:
                raise MiniredError("unknown_role", "Rol no válido.")
            for row in self.rows:
                if row["owner"] == owner and row.get("prediction_id") == prediction_id:
                    if row["rol"] != role:
                        raise MiniredError("feedback_conflict", "Conflicto.", 409)
                    return row["id"]
            return self._row(owner, bundle.version, result["skills_reconocidas"] + result["skills_desconocidas"], role, result["predicted_role"], prediction_id)

    def _row(self, owner, version, skills, role, predicted=None, prediction_id=None):
        identifier = len(self.rows) + 1
        self.rows.append({"id": identifier, "owner": owner, "prediction_id": prediction_id, "model_version": version, "skills": skills, "rol": role, "rol_predicho": predicted, "tipo": "correccion" if predicted and predicted != role else "validacion", "created_at": datetime.now(timezone.utc).isoformat()})
        return identifier

    def feedback_profile(self, owner, version, skills, role):
        with self.lock:
            return self._row(owner, version, skills, role)

    def observations(self, owner, after, limit):
        with self.lock:
            rows = [{k: deepcopy(v) for k, v in row.items() if k not in ("owner", "prediction_id")} for row in self.rows if row["owner"] == owner and row["id"] > after][:limit + 1]
        yield from rows


class EngineTests(unittest.TestCase):
    def setUp(self):
        self.model, self.metadata = model_pair()

    def test_real_onnx_vector_probabilities_and_alias_normalization(self):
        bundle = compile_bundle(self.model, self.metadata)
        prediction = bundle.predict([" PYTHON ", "new-skill", "python"])
        self.assertEqual(prediction["vector"], [1.0, 0.0])
        self.assertEqual(prediction["skills_reconocidas"], ["python"])
        self.assertEqual(prediction["skills_desconocidas"], ["new-skill"])
        self.assertEqual(prediction["predicted_role"], "Analista")
        self.assertAlmostEqual(sum(prediction["probabilities"].values()), 1)
        self.assertAlmostEqual(prediction["porcentaje_afinidad"], prediction["confidence"] * 100)

    def test_probability_mode_does_not_apply_softmax_twice(self):
        raw = compile_bundle(self.model, self.metadata).predict(["python"])
        model, metadata = model_pair(probabilities=True)
        declared = compile_bundle(model, metadata).predict(["python"])
        self.assertAlmostEqual(raw["confidence"], declared["confidence"], places=6)
        self.metadata["output_type"] = "probabilities"
        with self.assertRaises(MiniredError):
            compile_bundle(self.model, self.metadata)

    def test_maps_reject_noncontiguous_bool_collisions_and_duplicate_roles(self):
        for change in ({"skills_map": {"python": True, "docker": 1}}, {"skills_map": {"python": 0, "docker": 2}}, {"skills_map": {"Python": 0, " python ": 1}}, {"roles_map": {"0": "Same", "1": "Same"}}, {"roles_map": {"01": "A", "1": "B"}}):
            with self.subTest(change=change), self.assertRaises(MiniredError):
                compile_bundle(self.model, {**self.metadata, **change})

    def test_checksum_and_dimension_validation(self):
        metadata = {**self.metadata, "vector_system": {"onnx_sha256": hashlib.sha256(self.model).hexdigest()}}
        compile_bundle(self.model, metadata)
        metadata["vector_system"]["onnx_sha256"] = "0" * 64
        with self.assertRaises(MiniredError):
            compile_bundle(self.model, metadata)
        self.metadata["skills_map"]["aws"] = 2
        with self.assertRaises(MiniredError):
            compile_bundle(self.model, self.metadata)

    def test_external_custom_control_flow_and_excessive_shapes_rejected(self):
        for variant in ("external", "custom", "loop", "huge", "dynamic", "nonfinite"):
            model = onnx.load_model_from_string(self.model)
            if variant == "external":
                model.graph.initializer[0].data_location = TensorProto.EXTERNAL
                entry = model.graph.initializer[0].external_data.add()
                entry.key, entry.value = "location", "../private.bin"
            elif variant == "custom":
                model.graph.node[0].domain = "untrusted.custom"
            elif variant == "loop":
                model.graph.node[0].op_type = "Loop"
            elif variant == "huge":
                model.graph.initializer[0].dims[0] = 2 ** 30
            elif variant == "dynamic":
                model.graph.input[0].type.tensor_type.shape.dim[0].dim_param = "batch"
            else:
                model.graph.initializer[0].raw_data = np.array([[np.inf, 0], [0, 0]], dtype=np.float32).tobytes()
            with self.subTest(variant=variant), self.assertRaises(MiniredError):
                compile_bundle(model.SerializeToString(), self.metadata)

    def test_empty_unknown_and_oversized_profile_rejected(self):
        bundle = compile_bundle(self.model, self.metadata)
        for skills in ([], ["missing"], [None], ["x\x00y"]):
            with self.subTest(skills=skills), self.assertRaises(MiniredError):
                bundle.predict(skills)
        with self.assertRaises(MiniredError):
            normalize_skills([str(i) + "x" * 150 for i in range(4096)])
        with self.assertRaises(MiniredError):
            normalize_skills(["ß" * 160])

    def test_invalid_replacement_keeps_active_pair(self):
        store = FakeStore()
        runtime = Runtime(store)
        original = runtime.publish(OWNER, self.model, self.metadata)
        with self.assertRaises(MiniredError):
            runtime.publish(OWNER, b"not onnx", self.metadata)
        self.assertEqual(runtime.status(OWNER)["version"], original["version"])
        self.assertEqual(store.published, 1)

    def test_two_replicas_refresh_and_inflight_request_keeps_old_pair(self):
        store = FakeStore()
        first, second = Runtime(store), Runtime(store)
        old = first.publish(OWNER, self.model, self.metadata)["version"]
        bundle = second.require_active(OWNER)
        entered, release = threading.Event(), threading.Event()

        class BlockingSession:
            def run(self, *args):
                entered.set()
                self.assert_released = release.wait(5)
                if not self.assert_released:
                    raise RuntimeError("test timeout")
                return bundle.session.run(*args)

        second._cache[OWNER] = replace(bundle, session=BlockingSession())
        with ThreadPoolExecutor(max_workers=1) as executor:
            request = executor.submit(second.predict, OWNER, ["python"])
            self.assertTrue(entered.wait(5))
            new_model, new_metadata = model_pair("New ")
            new = first.publish(OWNER, new_model, new_metadata)["version"]
            release.set()
            original = request.result(5)
        self.assertEqual(original["version"], old)
        self.assertEqual(original["predicted_role"], "Analista")
        fresh = second.predict(OWNER, ["python"])
        self.assertEqual(fresh["version"], new)
        self.assertEqual(fresh["predicted_role"], "New Analista")

    def test_feedback_is_immutable_preserves_new_skills_and_old_version(self):
        store = FakeStore()
        runtime = Runtime(store)
        runtime.publish(OWNER, self.model, self.metadata)
        prediction = runtime.predict(OWNER, ["python", "new-skill"])
        runtime.publish(OWNER, *model_pair("New "))
        first = runtime.feedback(OWNER, prediction["prediction_id"], None, "Cloud")
        duplicate = runtime.feedback(OWNER, prediction["prediction_id"], None, "Cloud")
        self.assertEqual(first, duplicate)
        with self.assertRaises(MiniredError) as conflict:
            runtime.feedback(OWNER, prediction["prediction_id"], None, "Analista")
        self.assertEqual(conflict.exception.status, 409)
        page = export_page(store, OWNER, 0, 10)
        self.assertEqual(page["observations"][0]["model_version"], prediction["version"])
        self.assertEqual(page["observations"][0]["skills"], ["python", "new-skill"])
        self.assertEqual(page["observations"][0]["tipo"], "correccion")
        with self.assertRaises(MiniredError):
            runtime.feedback(OTHER, prediction["prediction_id"], None, "Cloud")

    def test_feedback_profiles_export_keyset_and_owner_isolation(self):
        store = FakeStore()
        runtime = Runtime(store)
        runtime.publish(OWNER, self.model, self.metadata)
        for i in range(3):
            runtime.feedback(OWNER, None, ["new-" + str(i)], "Cloud")
        page = export_page(store, OWNER, 0, 2)
        self.assertEqual(page["count"], 2)
        self.assertTrue(page["has_more"])
        next_page = export_page(store, OWNER, page["next_cursor"], 2)
        self.assertEqual(next_page["count"], 1)
        self.assertFalse(next_page["has_more"])
        self.assertEqual(yaml.safe_load(page["yaml"])["observations"], page["observations"])
        self.assertEqual(export_page(store, OTHER, 0, 500)["count"], 0)
        self.assertEqual(runtime.status(OTHER)["active"], False)

    def test_uploaded_oblivious_pair_when_available(self):
        path = Path(__file__).resolve().parents[2] / "oblivious-local-source"
        if not (path / "minired.onnx").exists():
            self.skipTest("Private uploaded model is intentionally not committed")
        bundle = compile_bundle((path / "minired.onnx").read_bytes(), json.loads((path / "metadata.json").read_text()))
        prediction = bundle.predict(["python", "docker"])
        self.assertEqual(len(prediction["vector"]), 4)
        self.assertIn(prediction["predicted_role"], ("Arquitecto Cloud", "Analista de Datos"))


class APITests(unittest.TestCase):
    def setUp(self):
        self.store = FakeStore()
        self.client = TestClient(create_app(self.store, KEY))
        self.client.__enter__()
        self.headers = {"X-Hashcod-Minired-Key": KEY, "X-Hashcod-Minired-Owner": OWNER}

    def tearDown(self):
        self.client.__exit__(None, None, None)

    def test_private_auth_and_inactive_status(self):
        self.assertEqual(self.client.get("/internal/minired/status").status_code, 401)
        bad = {**self.headers, "X-Hashcod-Minired-Owner": "bad"}
        self.assertEqual(self.client.get("/internal/minired/status", headers=bad).status_code, 401)
        status = self.client.get("/internal/minired/status", headers=self.headers)
        self.assertEqual(status.status_code, 200)
        self.assertFalse(status.json()["active"])
        self.assertEqual(self.client.get("/docs", headers=self.headers).status_code, 404)

    def test_full_contract_and_sanitized_validation(self):
        model, metadata = model_pair()
        upload = self.client.post("/internal/minired/package", headers=self.headers, json={"model_base64": base64.b64encode(model).decode(), "metadata": metadata})
        self.assertEqual(upload.status_code, 200, upload.text)
        prediction = self.client.post("/internal/minired/predict", headers=self.headers, json={"skills_usuario": ["python", "newskill"]})
        self.assertEqual(prediction.status_code, 200, prediction.text)
        body = prediction.json()
        confirmation = self.client.post("/internal/minired/feedback", headers=self.headers, json={"prediction_id": body["prediction_id"], "rol_correcto": "Cloud"})
        self.assertEqual(confirmation.status_code, 200, confirmation.text)
        export = self.client.get("/internal/minired/export?limit=1", headers=self.headers)
        self.assertEqual(export.status_code, 200)
        self.assertIn("newskill", export.json()["observations"][0]["skills"])
        self.assertEqual(self.client.get("/internal/minired/export?limit=501", headers=self.headers).status_code, 422)
        bad = self.client.post("/internal/minired/predict", headers=self.headers, json={"skills": "SECRET INPUT"})
        self.assertEqual(bad.status_code, 422)
        self.assertNotIn("SECRET INPUT", bad.text)
        self.assertEqual(self.client.post("/internal/minired/predict", headers=self.headers, json={"skills": ["python"], "skills_usuario": ["docker"]}).status_code, 422)

    def test_body_size_is_bounded_before_json_decode(self):
        response = self.client.post("/internal/minired/predict", headers=self.headers, content=b"x" * (768 * 1024 + 1))
        self.assertEqual(response.status_code, 413)

    def test_database_connection_error_has_no_dsn(self):
        store = Store("postgresql://secret_user:secret_password@127.0.0.1:1/secret_db?sslmode=disable")
        with self.assertRaises(MiniredError) as error:
            store.active(OWNER)
        self.assertEqual(error.exception.status, 503)
        self.assertNotIn("secret", str(error.exception))


def test_dsn():
    value = os.environ.get("MINIRED_TEST_DATABASE_URL")
    if not value:
        return None
    parsed = urlparse(value)
    if parsed.scheme not in ("postgres", "postgresql") or not parsed.path.rstrip("/").split("/")[-1].endswith("_test"):
        raise RuntimeError("MINIRED_TEST_DATABASE_URL must explicitly name a *_test database")
    return value


@unittest.skipUnless(test_dsn(), "Set MINIRED_TEST_DATABASE_URL to an isolated *_test PostgreSQL database")
class PostgreSQLTests(unittest.TestCase):
    def setUp(self):
        self.owner, self.other = str(uuid.uuid4()), str(uuid.uuid4())
        self.store = Store(test_dsn())
        self.store.ensure_schema()
        self.runtime = Runtime(self.store)

    def tearDown(self):
        with self.store.connect() as connection:
            for table in ("observaciones_aprendizaje", "predictions", "active_pairs"):
                connection.execute("DELETE FROM hashcod_minired." + table + " WHERE owner_id IN (%s,%s)", (self.owner, self.other))

    def test_atomic_pair_inference_feedback_export_owner_and_replica_parity(self):
        model, metadata = model_pair()
        self.store.ensure_schema()
        self.assertFalse(self.runtime.status(self.owner)["active"])
        published = self.runtime.publish(self.owner, model, metadata)
        other_replica = Runtime(Store(test_dsn()))
        self.assertEqual(other_replica.status(self.owner)["version"], published["version"])
        prediction = other_replica.predict(self.owner, ["python", "future-skill"])
        self.runtime.publish(self.owner, *model_pair("New "))
        self.assertNotEqual(other_replica.status(self.owner)["version"], published["version"])
        observed = self.runtime.feedback(self.owner, prediction["prediction_id"], None, "Cloud")
        self.assertEqual(observed, self.runtime.feedback(self.owner, prediction["prediction_id"], None, "Cloud"))
        with self.assertRaises(MiniredError) as conflict:
            self.runtime.feedback(self.owner, prediction["prediction_id"], None, "Analista")
        self.assertEqual(conflict.exception.status, 409)
        with self.assertRaises(MiniredError) as isolated:
            self.runtime.feedback(self.other, prediction["prediction_id"], None, "Cloud")
        self.assertEqual(isolated.exception.status, 404)
        profile = self.runtime.feedback(self.owner, None, ["newskill"], "New Cloud")
        page = export_page(self.store, self.owner, 0, 1)
        self.assertTrue(page["has_more"])
        self.assertEqual(page["observations"][0]["skills"], ["python", "future-skill"])
        self.assertEqual(page["observations"][0]["model_version"], prediction["version"])
        second = export_page(self.store, self.owner, page["next_cursor"], 1)
        self.assertEqual(second["observations"][0]["id"], profile["observation_id"])
        self.assertFalse(second["has_more"])
        self.assertEqual(export_page(self.store, self.other, 0, 500)["observations"], [])
        old = self.runtime.status(self.owner)["version"]
        with self.assertRaises(MiniredError):
            self.runtime.publish(self.owner, b"bad", metadata)
        self.assertEqual(self.runtime.status(self.owner)["version"], old)

    def test_private_schema_has_no_public_grants(self):
        with self.store.connect() as connection:
            result = connection.execute("SELECT count(*) AS count FROM information_schema.role_table_grants WHERE table_schema='hashcod_minired' AND grantee='PUBLIC'").fetchone()
        self.assertEqual(result["count"], 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
