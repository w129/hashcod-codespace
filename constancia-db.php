<?php
/**
 * Database layer of the constancia ledger: SQLite (default, one instance) or PostgreSQL (shared, 2+ instances).
 *
 * PostgreSQL is selected ONLY by HASHCOD_SEAL_DATABASE_URL (postgres://user:pass@host:5432/db[?sslmode=require]); a generic
 * DATABASE_URL is deliberately ignored so a platform default can never silently move the evidence. If the variable is set but the
 * pdo_pgsql extension is missing, opening the database FAILS loudly instead of falling back to SQLite (that would split the ledger).
 *
 * Dialect differences handled here, so the rest of the code stays the same:
 *   - schema, and "append-only" enforced by triggers (UPDATE / DELETE / TRUNCATE are rejected by the database itself)
 *   - transactions: SQLite BEGIN IMMEDIATE, PostgreSQL BEGIN + a transaction-level advisory lock, so numbering and the hash
 *     chain stay strictly sequential across any number of instances
 *   - binary columns: stored as base64 TEXT on PostgreSQL (no stream resources / escaping), raw BLOB on SQLite
 */

const CONSTANCIA_PG_LOCK = 727001;      // serializes ledger appends / numbering / restore
const CONSTANCIA_PG_DDL_LOCK = 727002;  // serializes schema creation
const CONSTANCIA_PG_SCHEMA = '1';
const CONSTANCIA_BLOB_COLUMNS = ['tsa_reply', 'cod', 'tsr_primary', 'tsr_external'];

function constanciaDbUrl(): string {
    $v = getenv('HASHCOD_SEAL_DATABASE_URL');
    return is_string($v) ? trim($v) : '';
}

function constanciaIsPg(PDO $pdo): bool { return $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'pgsql'; }

/** @return array{dsn:string,user:string,pass:string,schema:string} */
function constanciaPgParse(string $url): array {
    $p = parse_url($url);
    if (!is_array($p) || !in_array($p['scheme'] ?? '', ['postgres', 'postgresql'], true) || empty($p['host']) || empty($p['path']) || trim($p['path'], '/') === '') {
        throw new RuntimeException('seal_db_url_invalid');
    }
    parse_str((string)($p['query'] ?? ''), $q);
    $sslmode = isset($q['sslmode']) && in_array($q['sslmode'], ['disable', 'allow', 'prefer', 'require', 'verify-ca', 'verify-full'], true) ? $q['sslmode'] : 'prefer';
    $port = (int)($p['port'] ?? 5432);
    $host = strtolower((string)$p['host']);
    $supabase = (bool)preg_match('/(^|\.)(supabase\.co|supabase\.com)$/', $host);
    // Supabase's transaction pooler (port 6543) drops session state: the advisory locks and prepared statements this ledger relies on
    // need a whole session. Its session pooler (port 5432 on *.pooler.supabase.com) or the direct connection work.
    if ($supabase && $port === 6543) throw new RuntimeException('seal_db_use_session_pooler');
    // Schema: ?schema=name. On Supabase the default is a private schema, because Supabase publishes the «public» schema through its
    // REST API with the anonymous key the web pages carry: the platform's tables must never land there.
    $schema = isset($q['schema']) && is_string($q['schema']) ? $q['schema'] : ($supabase ? 'hashcod_private' : '');
    if ($schema !== '' && !preg_match('/^[a-z_][a-z0-9_]{0,62}$/', $schema)) throw new RuntimeException('seal_db_schema_invalid');
    if ($supabase && $schema === 'public') throw new RuntimeException('seal_db_public_schema_refused');
    if ($supabase && $sslmode === 'prefer') $sslmode = 'require';
    $dsn = 'pgsql:host=' . $p['host'] . ';port=' . $port . ';dbname=' . rawurldecode(trim($p['path'], '/')) . ';sslmode=' . $sslmode . ';connect_timeout=5';
    return ['dsn' => $dsn, 'user' => isset($p['user']) ? rawurldecode($p['user']) : '', 'pass' => isset($p['pass']) ? rawurldecode($p['pass']) : '', 'schema' => $schema];
}

function constanciaOpenPg(string $url): PDO {
    if (!extension_loaded('pdo_pgsql')) throw new RuntimeException('seal_db_pdo_pgsql_missing');
    $c = constanciaPgParse($url);
    $pdo = new PDO($c['dsn'], $c['user'], $c['pass'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false, PDO::ATTR_STRINGIFY_FETCHES => false]);
    $pdo->exec("SET lock_timeout = '20s'; SET statement_timeout = '60s'; SET TIME ZONE 'UTC'");
    if ($c['schema'] !== '') constanciaUsePrivateSchema($pdo, $c['schema']);
    constanciaEnsureSchemaPg($pdo);
    return $pdo;
}

/**
 * Every table of the platform lives in $schema. Supabase's API roles (anon, authenticated) get no access to it at all, so even a
 * later change to what the REST API exposes cannot reach the data.
 */
function constanciaUsePrivateSchema(PDO $pdo, string $schema): void {
    $quoted = '"' . $schema . '"';
    // fast path (every request): the schema exists, only the search path is set
    $st = $pdo->prepare('SELECT 1 FROM pg_namespace WHERE nspname = ?'); $st->execute([$schema]);
    if ($st->fetchColumn() === false) {
        // created once, under the same lock as the tables: concurrent CREATE SCHEMA IF NOT EXISTS can collide in the catalog
        $pdo->exec('SELECT pg_advisory_lock(' . CONSTANCIA_PG_DDL_LOCK . ')');
        try {
            $pdo->exec("CREATE SCHEMA IF NOT EXISTS $quoted");
            $pdo->exec("REVOKE ALL ON SCHEMA $quoted FROM PUBLIC");
            foreach ($pdo->query("SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated')")->fetchAll(PDO::FETCH_COLUMN) as $role) {
                $pdo->exec("REVOKE ALL ON SCHEMA $quoted FROM \"$role\"");
                $pdo->exec("ALTER DEFAULT PRIVILEGES IN SCHEMA $quoted REVOKE ALL ON TABLES FROM \"$role\"");
            }
        } finally { $pdo->exec('SELECT pg_advisory_unlock(' . CONSTANCIA_PG_DDL_LOCK . ')'); }
    }
    $pdo->exec("SET search_path TO $quoted");
}

function constanciaEnsureSchemaPg(PDO $pdo): void {
    // Fast path (every request): no DDL at all once the schema is at this version.
    if ($pdo->query("SELECT to_regclass('schema_meta')")->fetchColumn() !== null
        && $pdo->query("SELECT v FROM schema_meta WHERE k='constancia'")->fetchColumn() === CONSTANCIA_PG_SCHEMA) return;
    // Everything that creates objects runs under one lock: concurrent CREATE ... IF NOT EXISTS can still collide in PostgreSQL's catalog.
    $pdo->exec('SELECT pg_advisory_lock(' . CONSTANCIA_PG_DDL_LOCK . ')');
    try {
        $pdo->exec('CREATE TABLE IF NOT EXISTS schema_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
        if ($pdo->query("SELECT v FROM schema_meta WHERE k='constancia'")->fetchColumn() === CONSTANCIA_PG_SCHEMA) return;   // another instance finished first
        $pdo->exec("CREATE TABLE IF NOT EXISTS counters (year INTEGER PRIMARY KEY, last INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS constancias (number TEXT PRIMARY KEY, year INTEGER NOT NULL, seq INTEGER NOT NULL, credential_id TEXT NOT NULL,
                holder_type TEXT NOT NULL, holder_name TEXT NOT NULL, holder_tax_id_enc TEXT, holder_did TEXT,
                asset_name TEXT NOT NULL, asset_type TEXT NOT NULL, version TEXT NOT NULL, description TEXT, license TEXT, ai_use TEXT NOT NULL,
                visibility TEXT NOT NULL, digest TEXT NOT NULL, merkle_root TEXT, manifest_json TEXT, credential_json TEXT NOT NULL,
                fingerprint TEXT NOT NULL, tsa_reply TEXT NOT NULL, tsa_gen_time TEXT NOT NULL, tsa_name TEXT, tsa_url TEXT, anchors_json TEXT NOT NULL,
                seal_seed TEXT NOT NULL, template_version TEXT NOT NULL, ledger_hash TEXT NOT NULL, cod TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'vigente', revoked_at TEXT, revoke_reason TEXT, created_at BIGINT NOT NULL, UNIQUE(year, seq));
            CREATE TABLE IF NOT EXISTS ledger (seq BIGINT PRIMARY KEY, entry_json TEXT NOT NULL, prev_hash TEXT NOT NULL, entry_hash TEXT NOT NULL, created_at BIGINT NOT NULL);
            CREATE TABLE IF NOT EXISTS unlock_attempts (ip_hash TEXT NOT NULL, at BIGINT NOT NULL);
            CREATE TABLE IF NOT EXISTS ledger_anchors (id BIGSERIAL PRIMARY KEY, ledger_seq BIGINT NOT NULL, head_hash TEXT NOT NULL, head_json TEXT NOT NULL,
                fingerprint TEXT NOT NULL, anchors_json TEXT NOT NULL, tsr_primary TEXT NOT NULL, tsr_external TEXT, created_at BIGINT NOT NULL, UNIQUE(ledger_seq, head_hash));
            CREATE OR REPLACE FUNCTION hashcod_append_only() RETURNS trigger LANGUAGE plpgsql AS \$f\$
              BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'integrity_constraint_violation'; END; \$f\$;");
        foreach (['ledger', 'ledger_anchors'] as $t) {
            $pdo->exec("DROP TRIGGER IF EXISTS {$t}_no_change ON {$t}; DROP TRIGGER IF EXISTS {$t}_no_truncate ON {$t};
                CREATE TRIGGER {$t}_no_change BEFORE UPDATE OR DELETE ON {$t} FOR EACH ROW EXECUTE FUNCTION hashcod_append_only();
                CREATE TRIGGER {$t}_no_truncate BEFORE TRUNCATE ON {$t} FOR EACH STATEMENT EXECUTE FUNCTION hashcod_append_only();");
        }
        $pdo->exec("INSERT INTO schema_meta (k, v) VALUES ('constancia', '" . CONSTANCIA_PG_SCHEMA . "') ON CONFLICT (k) DO UPDATE SET v = excluded.v");
    } finally { $pdo->exec('SELECT pg_advisory_unlock(' . CONSTANCIA_PG_DDL_LOCK . ')'); }
}

/** Starts a write transaction that serializes with every other writer (any instance). */
function constanciaBegin(PDO $pdo): void {
    if (constanciaIsPg($pdo)) { $pdo->exec('BEGIN'); $pdo->exec('SELECT pg_advisory_xact_lock(' . CONSTANCIA_PG_LOCK . ')'); return; }
    $pdo->exec('BEGIN IMMEDIATE');
}

/** Raw bytes -> what the column stores. */
function constanciaBlobIn(PDO $pdo, ?string $bin): ?string { return $bin !== null && constanciaIsPg($pdo) ? base64_encode($bin) : $bin; }

/** Normalizes a fetched row so callers always see raw bytes in the binary columns. */
function constanciaRowOut(PDO $pdo, $row) {
    if (!is_array($row) || !constanciaIsPg($pdo)) return $row;
    foreach (CONSTANCIA_BLOB_COLUMNS as $c) if (isset($row[$c]) && is_string($row[$c])) $row[$c] = (string)base64_decode($row[$c], true);
    return $row;
}

function constanciaCounterMaxSql(PDO $pdo): string {
    return constanciaIsPg($pdo)
        ? 'INSERT INTO counters (year, last) VALUES (?,?) ON CONFLICT(year) DO UPDATE SET last=GREATEST(counters.last, excluded.last)'
        : 'INSERT INTO counters (year, last) VALUES (?,?) ON CONFLICT(year) DO UPDATE SET last=MAX(last, excluded.last)';
}
