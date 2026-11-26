"""Registro de MRN (Admin › MRN) y entrenamiento A-02 contra PostgreSQL real.

Uso: MINIRED_TEST_DATABASE_URL=postgresql://…/algo_test python -m unittest tests/test_minired_registry.py
Sin esa variable, solo corre la prueba de la corrección A-02 (no necesita base de datos).
"""

import base64
import os
from pathlib import Path
import sys
import unittest
import uuid

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "minired-runtime"))
import mrn_a01  # noqa: E402

ROLES = {"roles": [
    {"nombre": "Developer", "skills": ["python", "java", "c"]},
    {"nombre": "Security", "skills": ["crypto", "audit", "network"]},
    {"nombre": "Designer", "skills": ["vector", "layout", "color"]},
]}
KEY = "k" * 40


class A02GateGradients(unittest.TestCase):
    def test_the_25_gates_learn(self):
        result = mrn_a01.train(ROLES, epochs=120)
        # A-01 nunca movía las 4 puertas de entrada (su gradiente se cortaba); A-02 sí.
        self.assertGreater(float(np.abs(result["params"]["logits4"]).max()), 1e-3)
        self.assertGreater(float(np.abs(result["params"]["logits21"]).max()), 1e-3)
        self.assertEqual(result["history"][-1]["precision"], 1.0)

    def test_metadata_names_the_architecture(self):
        _, metadata, _, _ = mrn_a01.build_mrn_a01(ROLES, epochs=60)
        self.assertEqual(metadata["arquitectura"], "MRN A-02")
        self.assertEqual(metadata["vector_system"]["topologia"], "mrn_a02")


def test_database():
    value = os.environ.get("MINIRED_TEST_DATABASE_URL", "")
    return value if value.rsplit("/", 1)[-1].split("?")[0].endswith("_test") else ""


@unittest.skipUnless(test_database(), "MINIRED_TEST_DATABASE_URL (*_test) no está definido")
class Registry(unittest.TestCase):
    def setUp(self):
        from fastapi.testclient import TestClient
        from app import create_app
        from store import Store
        store = Store(test_database())
        with store.connect() as connection:
            connection.execute("DROP SCHEMA IF EXISTS hashcod_minired CASCADE")
        self.client = TestClient(create_app(store=store, key=KEY)).__enter__()
        self.owner, self.other = str(uuid.uuid4()), str(uuid.uuid4())

    def tearDown(self):
        self.client.__exit__(None, None, None)

    def call(self, method, path, owner, **kwargs):
        headers = {"X-Hashcod-Minired-Key": KEY, "X-Hashcod-Minired-Owner": owner}
        return getattr(self.client, method)("/internal/minired/" + path, headers=headers, **kwargs)

    def test_every_mrn_is_registered_and_can_be_assigned(self):
        trained = self.call("post", "mrn-a01/entrenar", self.owner, json={"roles_skills": ROLES, "epocas": 150})
        self.assertEqual(trained.status_code, 200, trained.text)
        again = self.call("post", "mrn-a01/entrenar", self.owner, json={"roles_skills": ROLES, "epocas": 80})
        self.assertEqual(again.status_code, 200)
        admin = "00000000-0000-0000-0000-000000000000"
        listing = self.call("get", "admin/models", admin).json()
        self.assertEqual(listing["total"], 2, "las dos MRN quedan guardadas, no solo la última")
        self.assertEqual(listing["accounts"], 1)
        newest, oldest = listing["models"]
        self.assertTrue(newest["activa"] and not oldest["activa"])
        self.assertEqual((newest["owner_id"], newest["origen"], newest["arquitectura"], newest["roles"], newest["skills"]),
                         (self.owner, "entrenada", "MRN A-02", 3, 9))
        self.assertIsNotNone(newest["precision"])
        detail = self.call("get", f"admin/model?id={oldest['id']}", admin).json()
        self.assertGreater(len(base64.b64decode(detail["model_base64"])), 100)
        self.assertEqual(set(detail["metadata"]["roles_map"].values()), {"Developer", "Security", "Designer"})

        assigned = self.call("post", "admin/assign", admin, json={"id": oldest["id"], "owner": self.other})
        self.assertEqual(assigned.status_code, 200, assigned.text)
        status = self.call("get", "status", self.other).json()
        self.assertTrue(status["active"])
        self.assertEqual(status["version"], oldest["version"], "la cuenta recibe exactamente la MRN elegida")
        predicted = self.call("post", "predict", self.other, json={"skills_usuario": ["crypto", "audit"]}).json()
        self.assertEqual(predicted["rol_recomendado"], "Security")
        mine = self.call("get", f"admin/models?owner={self.other}", admin).json()
        self.assertEqual((mine["total"], len(mine["models"]), mine["models"][0]["origen"], mine["models"][0]["asignada_desde"]),
                         (3, 1, "asignada", oldest["id"]))
        self.assertEqual(self.call("get", f"admin/model?id={uuid.uuid4()}", admin).status_code, 404)
        self.assertEqual(self.client.get("/internal/minired/admin/models").status_code, 401, "sin la clave privada no hay registro")

    def test_opencriptg_builds_without_publishing_and_publishes_for_an_account(self):
        # OpencriptG: entrenar SIN publicar (la MRN sale para cifrarse con el code elegido; no queda en claro en el registro)
        admin = "00000000-0000-0000-0000-000000000000"
        built = self.call("post", "mrn-a01/construir", admin, json={"roles_skills": ROLES, "epocas": 150})
        self.assertEqual(built.status_code, 200, built.text)
        body = built.json()
        self.assertGreater(len(base64.b64decode(body["model_base64"])), 100)
        self.assertEqual(body["metadata"]["arquitectura"], "MRN A-02")
        self.assertEqual(self.call("get", "admin/models", admin).json()["total"], 0, "construir no guarda nada")
        # …y, ya descifrada en OpencriptG, se activa en la cuenta elegida
        published = self.call("post", "admin/publish", admin, json={"owner": self.other, "model_base64": body["model_base64"], "metadata": body["metadata"]})
        self.assertEqual(published.status_code, 200, published.text)
        self.assertTrue(self.call("get", "status", self.other).json()["active"])
        predicted = self.call("post", "predict", self.other, json={"skills_usuario": ["vector", "color"]}).json()
        self.assertEqual(predicted["rol_recomendado"], "Designer")
        row = self.call("get", f"admin/models?owner={self.other}", admin).json()["models"][0]
        self.assertEqual(row["origen"], "asignada")
        broken = self.call("post", "admin/publish", admin, json={"owner": self.other, "model_base64": base64.b64encode(b"no-onnx").decode(), "metadata": body["metadata"]})
        self.assertNotEqual(broken.status_code, 200, "un paquete que no es una MRN válida no se activa")
        self.assertEqual(self.client.post("/internal/minired/admin/publish", json={}).status_code, 401)


if __name__ == "__main__":
    unittest.main()
