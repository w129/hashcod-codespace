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

    def publish(self, owner, bundle, origin="subida", source_model=None):
        import json
        metadata = json.loads(bundle.metadata_json)
        architecture = str(metadata.get("arquitectura") or (metadata.get("vector_system") or {}).get("topologia") or "")[:60]
        precision = metadata.get("precision_entrenamiento")
        precision = float(precision) if isinstance(precision, (int, float)) else None
        with self.connect() as connection:
            # Registro (Admin › MRN): toda MRN publicada queda guardada con su cuenta, en la misma transacción.
            connection.execute(
                """INSERT INTO hashcod_minired.models (owner_id, version, model, metadata, origen, arquitectura, precision, asignada_desde)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""",
                (owner, bundle.version, bundle.model_bytes, Jsonb(metadata), origin, architecture, precision, source_model),
            )
            connection.execute(
                """INSERT INTO hashcod_minired.active_pairs (owner_id, version, model, metadata)
                   VALUES (%s,%s,%s,%s)
                   ON CONFLICT (owner_id) DO UPDATE SET version=EXCLUDED.version,
                       model=EXCLUDED.model, metadata=EXCLUDED.metadata, updated_at=clock_timestamp()""",
                (owner, bundle.version, bundle.model_bytes, Jsonb(metadata)),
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

    # --- Admin › MRN -------------------------------------------------------------------------------------------------

    def admin_models(self, before=None, owner=None, limit=50):
        """Registro completo, más reciente primero (sin los bytes del modelo)."""
        with self.connect() as connection:
            rows = connection.execute(
                """SELECT m.id, m.owner_id, m.version, m.origen, m.arquitectura, m.precision, m.asignada_desde, m.created_at,
                          octet_length(m.model) AS bytes, m.metadata->>'red_nombre' AS nombre,
                          (SELECT count(*) FROM jsonb_object_keys(COALESCE(m.metadata->'roles_map','{}'::jsonb))) AS roles,
                          (SELECT count(*) FROM jsonb_object_keys(COALESCE(m.metadata->'skills_map','{}'::jsonb))) AS skills,
                          (a.version = m.version) AS activa
                   FROM hashcod_minired.models m
                   LEFT JOIN hashcod_minired.active_pairs a ON a.owner_id = m.owner_id
                   WHERE (%(owner)s::uuid IS NULL OR m.owner_id = %(owner)s::uuid)
                     AND (%(before)s::timestamptz IS NULL OR m.created_at < %(before)s::timestamptz)
                   ORDER BY m.created_at DESC, m.id DESC LIMIT %(limit)s""",
                {"owner": owner, "before": before, "limit": limit + 1},
            ).fetchall()
            totals = connection.execute(
                "SELECT count(*) AS total, count(DISTINCT owner_id) AS cuentas FROM hashcod_minired.models").fetchone()
        for row in rows:
            row["id"], row["owner_id"] = str(row["id"]), str(row["owner_id"])
            row["asignada_desde"] = str(row["asignada_desde"]) if row["asignada_desde"] else None
            row["created_at"] = row["created_at"].isoformat()
            row["activa"] = bool(row["activa"])
        return rows[:limit], len(rows) > limit, totals

    def admin_model(self, model_id):
        with self.connect() as connection:
            row = connection.execute(
                """SELECT m.id, m.owner_id, m.version, m.model, m.metadata, m.origen, m.arquitectura, m.precision, m.created_at,
                          (a.version = m.version) AS activa
                   FROM hashcod_minired.models m LEFT JOIN hashcod_minired.active_pairs a ON a.owner_id = m.owner_id
                   WHERE m.id = %s""", (model_id,)).fetchone()
        if row is None:
            raise MiniredError("model_not_found", "No se encontró esa MRN.", 404)
        return row
