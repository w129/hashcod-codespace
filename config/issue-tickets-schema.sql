-- Issue ticket (issue-ticket-lib.php, docs/ISSUE_TICKETS.md): tablas de solo inserción en el PostgreSQL compartido
-- (HASHCOD_STATE_DATABASE_URL). issue-ticket-lib.php lo aplica solo, una vez, con un candado de asesoría; también se puede
-- aplicar a mano. Es idempotente: no borra ni cambia nada que ya exista.
CREATE TABLE IF NOT EXISTS hc_issue_tickets (
  seq BIGSERIAL PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  request_id TEXT NOT NULL UNIQUE,
  owner_uid TEXT NOT NULL,
  owner_email TEXT NOT NULL,
  file_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_mime TEXT NOT NULL,
  file_size BIGINT NOT NULL CHECK (file_size >= 0),
  created_at BIGINT NOT NULL,
  seal TEXT NOT NULL CHECK (seal ~ '^[a-f0-9]{64}$')
);
CREATE INDEX IF NOT EXISTS hc_issue_tickets_owner ON hc_issue_tickets (owner_uid, seq DESC);
CREATE TABLE IF NOT EXISTS hc_issue_ticket_events (
  request_id TEXT NOT NULL REFERENCES hc_issue_tickets(request_id),
  n INTEGER NOT NULL CHECK (n >= 1),
  at_ms BIGINT NOT NULL,
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  detail TEXT NOT NULL,
  prev TEXT NOT NULL,
  hash TEXT NOT NULL CHECK (hash ~ '^[a-f0-9]{64}$'),
  PRIMARY KEY (request_id, n)
);
-- Nadie (tampoco la aplicación) puede cambiar ni borrar un ticket o un paso de su log.
CREATE OR REPLACE FUNCTION hc_issue_tickets_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'issue tickets are append-only' USING ERRCODE = 'insufficient_privilege';
END $$;
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['hc_issue_tickets', 'hc_issue_ticket_events'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = t || '_no_change' AND tgrelid = t::regclass) THEN
      EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION hc_issue_tickets_append_only()', t || '_no_change', t);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = t || '_no_truncate' AND tgrelid = t::regclass) THEN
      EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION hc_issue_tickets_append_only()', t || '_no_truncate', t);
    END IF;
  END LOOP;
END $$;
