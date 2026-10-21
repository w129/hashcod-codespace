"""Private PostgreSQL persistence. No local-file or SQLite fallback."""

import os
from contextlib import contextmanager
from pathlib import Path
import uuid

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from engine import MiniredError


class Store:
    def __init__(self, dsn=None):
        self.dsn = dsn if dsn is not None else os.environ.get("HASHCOD_MINIRED_DATABASE_URL", "")
        if not self.dsn:
            raise RuntimeError("La base de datos de mini redes no está configurada.")

    @contextmanager
    def connect(self):
        try:
            with psycopg.connect(
                self.dsn, connect_timeout=5, row_factory=dict_row,
                options="-c statement_timeout=10000 -c lock_timeout=5000 -c idle_in_transaction_session_timeout=15000",
            ) as connection:
                yield connection
        except psycopg.Error:
            raise MiniredError("database_unavailable", "La base de datos de mini redes no está disponible temporalmente.", 503) from None

    def ensure_schema(self):
        with self.connect() as connection:
            connection.execute("SELECT pg_advisory_xact_lock(730815, 1)")
            connection.execute(Path(__file__).with_name("schema.sql").read_text(encoding="utf-8"), prepare=False)

    @staticmethod
    def observation_lock(connection, owner):
        # Identity allocation is not commit order. Serialize each owner's inserts
        # and exports so an exported cursor cannot skip a still-uncommitted ID.
        connection.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,730816))", (owner,))

    def active(self, owner):
        with self.connect() as connection:
            return connection.execute(
                "SELECT version, model, metadata, updated_at FROM hashcod_minired.active_pairs WHERE owner_id=%s",
                (owner,),
            ).fetchone()

    def publish(self, owner, bundle):
        import json
        with self.connect() as connection:
            connection.execute(
                """INSERT INTO hashcod_minired.active_pairs (owner_id, version, model, metadata)
                   VALUES (%s,%s,%s,%s)
                   ON CONFLICT (owner_id) DO UPDATE SET version=EXCLUDED.version,
                       model=EXCLUDED.model, metadata=EXCLUDED.metadata, updated_at=clock_timestamp()""",
                (owner, bundle.version, bundle.model_bytes, Jsonb(json.loads(bundle.metadata_json))),
            )

    def prediction(self, owner, bundle, result):
        prediction_id = str(uuid.uuid4())
        with self.connect() as connection:
            connection.execute(
                """INSERT INTO hashcod_minired.predictions
                   (id,owner_id,model_version,skills,predicted_role,roles) VALUES (%s,%s,%s,%s,%s,%s)""",
                (prediction_id, owner, bundle.version, Jsonb(result["skills_reconocidas"] + result["skills_desconocidas"]),
                 result["predicted_role"], Jsonb(list(bundle.roles))),
            )
        return prediction_id

    def feedback_prediction(self, owner, prediction_id, role):
        with self.connect() as connection:
            self.observation_lock(connection, owner)
            prediction = connection.execute(
                """SELECT model_version, skills, predicted_role, roles
                   FROM hashcod_minired.predictions WHERE owner_id=%s AND id=%s""",
                (owner, prediction_id),
            ).fetchone()
            if prediction is None:
                raise MiniredError("prediction_not_found", "No se encontró esa predicción en tu cuenta.", 404)
            if role not in prediction["roles"]:
                raise MiniredError("unknown_role", "El rol no pertenece al modelo que generó la predicción.")
            kind = "validacion" if role == prediction["predicted_role"] else "correccion"
            inserted = connection.execute(
                """INSERT INTO hashcod_minired.observaciones_aprendizaje
                   (owner_id,prediction_id,model_version,skills,rol,rol_predicho,tipo)
                   VALUES (%s,%s,%s,%s,%s,%s,%s)
                   ON CONFLICT (owner_id,prediction_id) DO NOTHING RETURNING id""",
                (owner, prediction_id, prediction["model_version"], Jsonb(prediction["skills"]),
                 role, prediction["predicted_role"], kind),
            ).fetchone()
            if inserted:
                return inserted["id"]
            previous = connection.execute(
                "SELECT id,rol FROM hashcod_minired.observaciones_aprendizaje WHERE owner_id=%s AND prediction_id=%s",
                (owner, prediction_id),
            ).fetchone()
            if previous["rol"] != role:
                raise MiniredError("feedback_conflict", "La predicción ya tiene una observación diferente; las observaciones exportadas son inmutables.", 409)
            return previous["id"]

    def feedback_profile(self, owner, version, skills, role):
        with self.connect() as connection:
            self.observation_lock(connection, owner)
            return connection.execute(
                """INSERT INTO hashcod_minired.observaciones_aprendizaje
                   (owner_id,model_version,skills,rol,tipo) VALUES (%s,%s,%s,%s,'validacion') RETURNING id""",
                (owner, version, Jsonb(skills), role),
            ).fetchone()["id"]

    def observations(self, owner, after, limit):
        # Fetch one row at a time: a page must not load 500 large profiles into RAM.
        with self.connect() as connection:
            self.observation_lock(connection, owner)
            with connection.cursor(name="minired_export") as cursor:
                cursor.itersize = 1
                cursor.execute(
                    """SELECT id,model_version,skills,rol,rol_predicho,tipo,created_at
                       FROM hashcod_minired.observaciones_aprendizaje
                       WHERE owner_id=%s AND id>%s ORDER BY id ASC LIMIT %s""",
                    (owner, after, limit + 1),
                )
                for row in cursor:
                    row["created_at"] = row["created_at"].isoformat()
                    yield row
