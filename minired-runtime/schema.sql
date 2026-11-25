-- Run inside one transaction after pg_advisory_xact_lock(730815, 1).
CREATE SCHEMA IF NOT EXISTS hashcod_minired;
REVOKE ALL ON SCHEMA hashcod_minired FROM PUBLIC;

CREATE TABLE IF NOT EXISTS hashcod_minired.active_pairs (
    owner_id uuid PRIMARY KEY,
    version text NOT NULL CHECK (version ~ '^[0-9a-f]{64}$'),
    model bytea NOT NULL CHECK (octet_length(model) BETWEEN 1 AND 8388608),
    metadata jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS hashcod_minired.predictions (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL,
    model_version text NOT NULL,
    skills jsonb NOT NULL,
    predicted_role text NOT NULL,
    roles jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (owner_id, id)
);
CREATE INDEX IF NOT EXISTS minired_predictions_owner_created
    ON hashcod_minired.predictions (owner_id, created_at);

CREATE TABLE IF NOT EXISTS hashcod_minired.observaciones_aprendizaje (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    owner_id uuid NOT NULL,
    prediction_id uuid,
    model_version text NOT NULL,
    skills jsonb NOT NULL,
    rol text NOT NULL,
    rol_predicho text,
    tipo text NOT NULL CHECK (tipo IN ('correccion', 'validacion')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (owner_id, prediction_id)
        REFERENCES hashcod_minired.predictions (owner_id, id),
    UNIQUE (owner_id, prediction_id)
);
CREATE INDEX IF NOT EXISTS minired_observaciones_owner_id
    ON hashcod_minired.observaciones_aprendizaje (owner_id, id);

-- Registro de todas las MRN creadas (Admin › MRN): cada subida, entrenamiento o asignación queda guardada con su cuenta.
-- active_pairs sigue siendo la MRN en uso de cada cuenta; esta tabla conserva el historial completo.
CREATE TABLE IF NOT EXISTS hashcod_minired.models (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL,
    version text NOT NULL CHECK (version ~ '^[0-9a-f]{64}$'),
    model bytea NOT NULL CHECK (octet_length(model) BETWEEN 1 AND 8388608),
    metadata jsonb NOT NULL,
    origen text NOT NULL CHECK (origen IN ('subida', 'entrenada', 'asignada', 'anterior')),
    arquitectura text NOT NULL DEFAULT '',
    precision double precision,
    asignada_desde uuid,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS minired_models_created ON hashcod_minired.models (created_at DESC, id);
CREATE INDEX IF NOT EXISTS minired_models_owner ON hashcod_minired.models (owner_id, created_at DESC);
-- Las MRN activas creadas antes del registro también aparecen (una sola vez).
INSERT INTO hashcod_minired.models (owner_id, version, model, metadata, origen, arquitectura, created_at)
SELECT p.owner_id, p.version, p.model, p.metadata, 'anterior', COALESCE(p.metadata->>'arquitectura', p.metadata->'vector_system'->>'topologia', ''), p.updated_at
FROM hashcod_minired.active_pairs p
WHERE NOT EXISTS (SELECT 1 FROM hashcod_minired.models m WHERE m.owner_id = p.owner_id AND m.version = p.version);

REVOKE ALL ON ALL TABLES IN SCHEMA hashcod_minired FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA hashcod_minired FROM PUBLIC;
