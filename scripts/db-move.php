<?php
declare(strict_types=1);
/**
 * Moves the platform's database to another PostgreSQL (for example Supabase's, instead of a Postgres service paid on Railway).
 *
 *   php scripts/db-move.php --from <postgres://… | file.sqlite> --to <postgres://…> [--dry-run]
 *   php scripts/db-move.php --from-env [--dry-run]        FROM = HASHCOD_DB_MOVE_FROM, TO = HASHCOD_SEAL_DATABASE_URL (docker-entrypoint.sh)
 *   php scripts/db-move.php --from-env --verify           after the switch: did the old database get rows after the move?
 * FROM may be «sqlite»: the platform's own SQLite file.
 *
 * Copies EVERY table of the source (constancias and ledger, requests, admin passkeys and audit, search vectors, Dokploy register,
 * jobs…), not only the ones it knows: tables the target lacks are created from the source's own columns and primary key.
 * Rows keep their values (ledger positions and hashes included); serial counters continue after the copied ids.
 *
 * Safe by construction:
 *   - the source is only read (its session is set read-only) and is never changed;
 *   - it refuses if the source ledger is already broken, and if any target table already has rows (no merge, no overwrite);
 *   - after copying it compares the row count of every table and re-verifies the ledger's hash chain in the target;
 *   - one transaction: if anything fails, nothing stays in the target;
 *   - the target records where it came from (schema_meta «moved_from»), so running it again is a no-op;
 *   - URLs and passwords are never printed.
 * On Supabase the target uses the private schema of constancia-db.php (never «public», which Supabase's REST API publishes).
 * Exit codes: 0 moved / already moved / dry run · 1 error, target untouched · 3 target already has other data.
 */
if (PHP_SAPI !== 'cli') exit(1);
require_once __DIR__ . '/../constancia-lib.php';

$args = array_slice($argv, 1);
$opt = function (string $n) use ($args): ?string { $i = array_search($n, $args, true); return $i !== false ? ($args[$i + 1] ?? null) : null; };
$dry = in_array('--dry-run', $args, true);
$say = function (string $m): void { fwrite(STDOUT, '[db-move] ' . $m . "\n"); };
$fail = function (string $m, int $code = 1) use ($say): never { $say('NO SE MOVIÓ: ' . $m); exit($code); };
if (in_array('--from-env', $args, true)) { $from = trim((string)getenv('HASHCOD_DB_MOVE_FROM')); $to = trim((string)getenv('HASHCOD_SEAL_DATABASE_URL')); }
else { $from = (string)$opt('--from'); $to = (string)$opt('--to'); }
// «sqlite»: the platform's own SQLite database (a platform that never used PostgreSQL)
if ($from === 'sqlite') $from = constanciaEnv('HASHCOD_SEAL_DB', '') ?: constanciaDataDir() . '/constancias.sqlite';
if ($from === '' || $to === '') $fail('faltan el origen y el destino (--from y --to, o HASHCOD_DB_MOVE_FROM y HASHCOD_SEAL_DATABASE_URL).');
if ($from === $to) $fail('el origen y el destino son la misma base.');
$label = function (string $u): string { $p = parse_url($u); return is_array($p) && isset($p['host']) ? $p['host'] . '/' . trim((string)($p['path'] ?? ''), '/') : basename($u); };

// ---------------------------------------------------------------- open both sides
try {
    if (preg_match('#^postgres(ql)?://#', $from)) {
        $c = constanciaPgParse($from);
        $src = new PDO($c['dsn'], $c['user'], $c['pass'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
        $src->exec("SET default_transaction_read_only = on; SET statement_timeout = '300s'");
        if ($c['schema'] !== '') $src->exec('SET search_path TO "' . $c['schema'] . '"');
    } else {
        if (!is_file($from)) $fail('el archivo SQLite de origen no existe.');
        $src = new PDO('sqlite:' . $from, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
        $src->exec('PRAGMA query_only = ON');
    }
    $dst = constanciaOpenPg($to);   // creates the private schema (Supabase) and the constancia tables
} catch (Throwable $e) { $fail('no se pudo abrir una de las bases (' . $e->getMessage() . ').'); }
$srcPg = constanciaIsPg($src);
$say('origen ' . $label($from) . ' (' . ($srcPg ? 'PostgreSQL' : 'SQLite') . ') → destino ' . $label($to));

$moved = $dst->query("SELECT v FROM schema_meta WHERE k = 'moved_from'")->fetchColumn();
if (in_array('--verify', $args, true)) {
    // writes that reached the old database while the previous deployment was still answering (Railway overlaps them briefly)
    $then = json_decode((string)$dst->query("SELECT v FROM schema_meta WHERE k = 'moved_counts'")->fetchColumn(), true);
    if (!is_array($then)) { $say('nada que verificar: esta base no se movió con esta herramienta.'); exit(0); }
    $late = [];
    foreach ($then as $t => $n) { try { $now = (int)$src->query('SELECT COUNT(*) FROM "' . $t . '"')->fetchColumn(); if ($now > $n) $late[] = "$t +" . ($now - $n); } catch (Throwable $e) { /* table gone */ } }
    $say($late ? 'AVISO: la base vieja recibió filas después del traslado (' . implode(', ', $late) . '). No borres la vieja todavía: revisa esas filas.' : 'verificado: la base vieja no recibió nada después del traslado.');
    exit(0);
}
if ($moved !== false) { $say('ya movida antes (' . $moved . '): no se hace nada.'); exit(0); }

// ---------------------------------------------------------------- what is there to copy
$tables = $srcPg
    ? $src->query("SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY table_name")->fetchAll(PDO::FETCH_COLUMN)
    : $src->query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")->fetchAll(PDO::FETCH_COLUMN);
$tables = array_values(array_filter($tables, fn($t) => preg_match('/^[A-Za-z_][A-Za-z0-9_]{0,62}$/', $t)));
if (in_array('ledger', $tables, true) && constanciaLedgerCheck($src) !== null) $fail('el libro de constancias del origen no pasa su cadena de hashes: no se mueve evidencia dañada.');
$q = fn(string $name) => '"' . $name . '"';
$counts = [];
foreach ($tables as $t) $counts[$t] = (int)$src->query('SELECT COUNT(*) FROM ' . $q($t))->fetchColumn();
$say(count($tables) . ' tablas, ' . array_sum($counts) . ' filas: ' . implode(', ', array_map(fn($t) => "$t=" . $counts[$t], $tables)));

$exists = fn(string $t): bool => $dst->query("SELECT to_regclass(" . $dst->quote($q($t)) . ")")->fetchColumn() !== null;
$occupied = [];
foreach ($tables as $t) {
    if ($t === 'schema_meta' || !$exists($t)) continue;
    if ($t === 'counters' && (int)$dst->query('SELECT COUNT(*) FROM counters')->fetchColumn() === 0) continue;
    if ((int)$dst->query('SELECT COUNT(*) FROM ' . $q($t))->fetchColumn() > 0) $occupied[] = $t;
}
if ($occupied) $fail('el destino ya tiene datos en ' . implode(', ', $occupied) . '. No se mezclan bases: usa una vacía.', 3);
if ($dry) { $say('prueba (--dry-run): no se copió nada.'); exit(0); }

// ---------------------------------------------------------------- create missing tables like the source's
/** Column list of a source table: name, type for PostgreSQL, nullability, serial default. */
$columns = function (string $t) use ($src, $srcPg): array {
    $out = [];
    if ($srcPg) {
        $st = $src->prepare("SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ? ORDER BY ordinal_position");
        $st->execute([$t]);
        foreach ($st->fetchAll() as $c) {
            $serial = is_string($c['column_default']) && str_starts_with($c['column_default'], 'nextval(');
            $type = $serial ? ($c['data_type'] === 'bigint' ? 'BIGSERIAL' : 'SERIAL') : strtoupper($c['data_type']);
            $out[$c['column_name']] = ['type' => $type, 'null' => $c['is_nullable'] === 'YES', 'serial' => $serial];
        }
    } else {
        foreach ($src->query('PRAGMA table_info(' . '"' . $t . '"' . ')')->fetchAll() as $c) {
            $decl = strtoupper((string)$c['type']);
            $type = str_contains($decl, 'INT') ? 'BIGINT' : (str_contains($decl, 'REAL') || str_contains($decl, 'FLOA') || str_contains($decl, 'DOUB') ? 'DOUBLE PRECISION' : 'TEXT');
            $out[$c['name']] = ['type' => $type, 'null' => (int)$c['notnull'] === 0, 'serial' => false, 'pk' => (int)$c['pk']];
        }
    }
    return $out;
};
$primaryKey = function (string $t, array $cols) use ($src, $srcPg): array {
    if (!$srcPg) { $pk = array_filter($cols, fn($c) => ($c['pk'] ?? 0) > 0); uasort($pk, fn($a, $b) => $a['pk'] <=> $b['pk']); return array_keys($pk); }
    $st = $src->prepare("SELECT k.column_name FROM information_schema.table_constraints c JOIN information_schema.key_column_usage k
        ON k.constraint_name = c.constraint_name AND k.table_schema = c.table_schema WHERE c.table_schema = current_schema() AND c.table_name = ? AND c.constraint_type = 'PRIMARY KEY' ORDER BY k.ordinal_position");
    $st->execute([$t]);
    return $st->fetchAll(PDO::FETCH_COLUMN);
};

try {
    $dst->beginTransaction();
    $dst->exec('SELECT pg_advisory_xact_lock(' . CONSTANCIA_PG_LOCK . ')');
    foreach ($tables as $t) {
        $cols = $columns($t);
        if (!$cols) continue;
        if (!$exists($t)) {
            $defs = array_map(fn($name, $c) => $q($name) . ' ' . $c['type'] . ($c['null'] || $c['serial'] ? '' : ' NOT NULL'), array_keys($cols), $cols);
            $pk = $primaryKey($t, $cols);
            if ($pk) $defs[] = 'PRIMARY KEY (' . implode(', ', array_map($q, $pk)) . ')';
            $dst->exec('CREATE TABLE ' . $q($t) . ' (' . implode(', ', $defs) . ')');
        }
        // only the columns both sides have, in the target's spelling
        $st = $dst->prepare('SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ?');
        $st->execute([$t]);
        $targetCols = array_column($st->fetchAll(), 'data_type', 'column_name');
        $shared = array_values(array_filter(array_keys($cols), fn($name) => isset($targetCols[$name])));
        if (!$shared) continue;
        $insert = $dst->prepare('INSERT INTO ' . $q($t) . ' (' . implode(', ', array_map($q, $shared)) . ') VALUES (' . implode(', ', array_fill(0, count($shared), '?')) . ')'
            . ($t === 'schema_meta' || $t === 'counters' ? ' ON CONFLICT DO NOTHING' : ''));
        $read = $src->query('SELECT ' . implode(', ', array_map($q, $shared)) . ' FROM ' . $q($t));
        while ($row = $read->fetch()) {
            $values = [];
            foreach ($shared as $name) {
                $v = $row[$name];
                if (is_resource($v)) $v = stream_get_contents($v);
                // binary columns: raw in SQLite, base64 text in the PostgreSQL ledger (constancia-db.php)
                if (!$srcPg && in_array($name, CONSTANCIA_BLOB_COLUMNS, true) && $v !== null && $targetCols[$name] === 'text') $v = base64_encode((string)$v);
                if (is_bool($v)) $v = $v ? 1 : 0;
                $values[] = $v;
            }
            $insert->execute($values);
        }
        // serial counters continue after the copied ids
        foreach ($cols as $name => $c) {
            $seq = $dst->query('SELECT pg_get_serial_sequence(' . $dst->quote($q($t)) . ', ' . $dst->quote($name) . ')')->fetchColumn();
            if (is_string($seq) && $seq !== '') $dst->exec("SELECT setval('$seq', GREATEST((SELECT COALESCE(MAX(" . $q($name) . "), 0) FROM " . $q($t) . "), 1), (SELECT COUNT(*) > 0 FROM " . $q($t) . "))");
        }
    }
    // verify before committing: every table has the source's row count, and the ledger's chain holds in the target
    foreach ($tables as $t) {
        if ($t === 'schema_meta') continue;
        $n = (int)$dst->query('SELECT COUNT(*) FROM ' . $q($t))->fetchColumn();
        if ($n !== $counts[$t]) throw new RuntimeException("$t tiene $n filas en el destino y {$counts[$t]} en el origen");
    }
    if (in_array('ledger', $tables, true) && constanciaLedgerCheck($dst) !== null) throw new RuntimeException('la cadena de hashes del libro no se conserva en el destino');
    $dst->prepare("INSERT INTO schema_meta (k, v) VALUES ('moved_counts', ?)")->execute([json_encode($counts)]);
    $dst->prepare("INSERT INTO schema_meta (k, v) VALUES ('moved_from', ?)")->execute([$label($from) . ' · ' . gmdate('Y-m-d H:i:s') . ' UTC · ' . array_sum($counts) . ' filas']);
    $dst->commit();
} catch (Throwable $e) {
    if ($dst->inTransaction()) $dst->rollBack();
    $fail($e->getMessage() . ' (el destino quedó como estaba)');
}
$say('MOVIDA: ' . count($tables) . ' tablas y ' . array_sum($counts) . ' filas copiadas y verificadas' . (in_array('ledger', $tables, true) ? ', cadena del libro intacta' : '') . '. El origen no se tocó.');
exit(0);
