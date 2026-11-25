<?php
declare(strict_types=1);
/**
 * Moves the platform's database to another PostgreSQL (for example Supabase's, instead of a Postgres service paid on Railway).
 *
 *   php scripts/db-move.php --from <postgres://… | file.sqlite> --to <postgres://…> [--dry-run]
 *   php scripts/db-move.php --from-env [--dry-run]        FROM = HASHCOD_DB_MOVE_FROM, TO = HASHCOD_SEAL_DATABASE_URL (docker-entrypoint.sh)
 *   php scripts/db-move.php --from-env --verify           after the switch: did the old database get rows after the move?
 * FROM may be «sqlite»: the platform's own SQLite file.
 *   php scripts/db-move.php --minired --from-env [--dry-run|--verify]
 *                                                       the mini network's schema hashcod_minired (models, predictions, learning):
 *                                                       FROM = HASHCOD_MINIRED_DB_MOVE_FROM, TO = HASHCOD_MINIRED_DATABASE_URL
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
$minired = in_array('--minired', $args, true);
if (in_array('--from-env', $args, true)) {
    $from = trim((string)getenv($minired ? 'HASHCOD_MINIRED_DB_MOVE_FROM' : 'HASHCOD_DB_MOVE_FROM'));
    $to = trim((string)getenv($minired ? 'HASHCOD_MINIRED_DATABASE_URL' : 'HASHCOD_SEAL_DATABASE_URL'));
}
else { $from = (string)$opt('--from'); $to = (string)$opt('--to'); }
// «sqlite»: the platform's own SQLite database (a platform that never used PostgreSQL)
if ($from === 'sqlite') $from = constanciaEnv('HASHCOD_SEAL_DB', '') ?: constanciaDataDir() . '/constancias.sqlite';
if ($from === '' || $to === '') $fail('faltan el origen y el destino (--from y --to, o HASHCOD_DB_MOVE_FROM y HASHCOD_SEAL_DATABASE_URL).');
if ($from === $to) $fail('el origen y el destino son la misma base.');
$label = function (string $u): string { $p = parse_url($u); return is_array($p) && isset($p['host']) ? $p['host'] . '/' . trim((string)($p['path'] ?? ''), '/') : basename($u); };
if ($minired) { dbMoveMinired($from, $to, $dry, in_array('--verify', $args, true), $say, $fail, $label); exit(0); }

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
    // Two instances can start at once (replicas, or the overlap of a deploy). The second WAITS for the first (up to 15 min) instead of
    // giving up, then finds the move done and uses the new database: never one instance on each database.
    $dst->exec("SET lock_timeout = '900s'; SET statement_timeout = '900s'");
    $dst->beginTransaction();
    $dst->exec('SELECT pg_advisory_xact_lock(' . CONSTANCIA_PG_LOCK . ')');
    if ($dst->query("SELECT v FROM schema_meta WHERE k = 'moved_from'")->fetchColumn() !== false) {
        $dst->rollBack();
        $say('ya movida por otra instancia mientras esta esperaba: se usa la base nueva.');
        exit(0);
    }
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
        // many rows per INSERT: the target is usually in another data centre, and one round trip per row took longer than Railway's
        // healthcheck (it killed the container mid-copy and the transaction rolled back). ≤ 500 rows and ≤ 30000 parameters per statement.
        $tuple = '(' . implode(', ', array_fill(0, count($shared), '?')) . ')';
        $per = max(1, min(500, intdiv(30000, count($shared))));
        $buffer = []; $bufferRows = 0;
        // binary columns (bytea: images, files) must travel as binary; sent as text, PostgreSQL rejects them as invalid UTF-8
        $binary = array_map(fn($name) => $targetCols[$name] === 'bytea', $shared);
        $flush = function () use (&$buffer, &$bufferRows, $dst, $q, $t, $shared, $tuple, $binary) {
            if (!$bufferRows) return;
            $insert = $dst->prepare('INSERT INTO ' . $q($t) . ' (' . implode(', ', array_map($q, $shared)) . ') VALUES ' . implode(', ', array_fill(0, $bufferRows, $tuple))
                . ($t === 'schema_meta' || $t === 'counters' ? ' ON CONFLICT DO NOTHING' : ''));
            $width = count($shared);
            foreach ($buffer as $i => $v) {
                $type = $v === null ? PDO::PARAM_NULL : ($binary[$i % $width] ? PDO::PARAM_LOB : PDO::PARAM_STR);
                $insert->bindValue($i + 1, $v === null ? null : ($type === PDO::PARAM_LOB ? (string)$v : $v), $type);
            }
            $insert->execute();
            $buffer = []; $bufferRows = 0;
        };
        $read = $src->query('SELECT ' . implode(', ', array_map($q, $shared)) . ' FROM ' . $q($t));
        while ($row = $read->fetch()) {
            foreach ($shared as $name) {
                $v = $row[$name];
                if (is_resource($v)) $v = stream_get_contents($v);
                // binary columns: raw in SQLite, base64 text in the PostgreSQL ledger (constancia-db.php)
                if (!$srcPg && in_array($name, CONSTANCIA_BLOB_COLUMNS, true) && $v !== null && $targetCols[$name] === 'text') $v = base64_encode((string)$v);
                if (is_bool($v)) $v = $v ? 1 : 0;
                $buffer[] = $v;
            }
            if (++$bufferRows >= $per) $flush();
        }
        $flush();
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

/**
 * The mini network (minired-runtime): its own schema hashcod_minired, created in the target by its own schema.sql (types, checks,
 * defaults, indexes, foreign keys and revoked privileges exactly as the service makes them), then filled in dependency order.
 * Models are bytea (copied byte for byte), learning ids are an identity column (kept, and the identity continues after them).
 * The move is recorded as the schema's comment, so running it again is a no-op.
 */
function dbMoveMinired(string $from, string $to, bool $dry, bool $verify, callable $say, callable $fail, callable $label): void {
    $open = function (string $url, bool $readOnly) use ($fail): PDO {
        if (!preg_match('#^postgres(ql)?://#', $url)) $fail('la mini red solo vive en PostgreSQL.');
        $c = constanciaPgParse($url);
        $pdo = new PDO($c['dsn'], $c['user'], $c['pass'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
        $pdo->exec("SET statement_timeout = '300s'" . ($readOnly ? '; SET default_transaction_read_only = on' : ''));
        return $pdo;
    };
    try { $src = $open($from, true); $dst = $open($to, false); } catch (Throwable $e) { $fail('no se pudo abrir una de las bases (' . $e->getMessage() . ').'); }
    $say('mini red: origen ' . $label($from) . ' → destino ' . $label($to));
    $tables = ['active_pairs', 'predictions', 'observaciones_aprendizaje'];   // predictions before the learning rows that point at them
    if ($src->query("SELECT to_regnamespace('hashcod_minired')")->fetchColumn() === null) { $say('el origen no tiene datos de la mini red: nada que mover.'); return; }
    // Registro de todas las MRN (Admin › MRN): viaja con su historial completo. Un origen anterior al registro no tiene la
    // tabla; entonces sus MRN activas se registran en el destino al terminar (ver el final de la copia).
    $history = $src->query("SELECT to_regclass('hashcod_minired.models')")->fetchColumn() !== null;
    if ($history) $tables[] = 'models';
    $counts = [];
    foreach ($tables as $t) $counts[$t] = (int)$src->query("SELECT COUNT(*) FROM hashcod_minired.$t")->fetchColumn();
    $marker = $dst->query("SELECT obj_description(to_regnamespace('hashcod_minired'), 'pg_namespace')")->fetchColumn();
    if ($verify) {
        $then = is_string($marker) && preg_match('/counts=(\{.*\})/', $marker, $m) ? json_decode($m[1], true) : null;
        if (!is_array($then)) { $say('nada que verificar: la mini red no se movió con esta herramienta.'); return; }
        $late = []; foreach ($counts as $t => $n) if ($n > ($then[$t] ?? 0)) $late[] = "$t +" . ($n - $then[$t]);
        $say($late ? 'AVISO: la mini red vieja recibió filas después del traslado (' . implode(', ', $late) . '). No borres la vieja todavía.' : 'verificado: la mini red vieja no recibió nada después del traslado.');
        return;
    }
    if (is_string($marker) && str_starts_with($marker, 'moved_from ')) { $say('mini red ya movida antes: no se hace nada.'); return; }
    $say('mini red: ' . implode(', ', array_map(fn($t) => "$t=" . $counts[$t], $tables)));
    if ($dst->query("SELECT to_regnamespace('hashcod_minired')")->fetchColumn() !== null) {
        foreach ($tables as $t) {
            if ($dst->query("SELECT to_regclass('hashcod_minired.$t')")->fetchColumn() !== null && (int)$dst->query("SELECT COUNT(*) FROM hashcod_minired.$t")->fetchColumn() > 0) $fail("el destino ya tiene datos de la mini red en $t. No se mezclan bases.", 3);
        }
    }
    if ($dry) { $say('prueba (--dry-run): no se copió nada.'); return; }
    try {
        $dst->exec("SET lock_timeout = '900s'; SET statement_timeout = '900s'");   // a second instance waits for the first
        $dst->beginTransaction();
        $dst->exec('SELECT pg_advisory_xact_lock(730815, 1)');   // the service's own schema lock
        $again = $dst->query("SELECT obj_description(to_regnamespace('hashcod_minired'), 'pg_namespace')")->fetchColumn();
        if (is_string($again) && str_starts_with($again, 'moved_from ')) { $dst->rollBack(); $say('mini red ya movida por otra instancia mientras esta esperaba: se usa la base nueva.'); return; }
        $dst->exec((string)file_get_contents(__DIR__ . '/../minired-runtime/schema.sql'));
        foreach ($tables as $t) {
            $st = $dst->prepare("SELECT column_name, data_type, is_identity FROM information_schema.columns WHERE table_schema = 'hashcod_minired' AND table_name = ? ORDER BY ordinal_position");
            $st->execute([$t]);
            $cols = $st->fetchAll();
            $names = array_column($cols, 'column_name');
            $identity = in_array('YES', array_column($cols, 'is_identity'), true);
            // many rows per INSERT (see the seal copy): ≤ 200 rows and ≤ 30000 parameters per statement
            $tuple = '(' . implode(', ', array_fill(0, count($names), '?')) . ')';
            $per = max(1, min(200, intdiv(30000, max(1, count($names)))));
            $batch = [];
            $flush = function () use (&$batch, $dst, $t, $names, $identity, $tuple, $cols) {
                if (!$batch) return;
                $insert = $dst->prepare("INSERT INTO hashcod_minired.$t (" . implode(', ', $names) . ')' . ($identity ? ' OVERRIDING SYSTEM VALUE' : '') . ' VALUES ' . implode(', ', array_fill(0, count($batch), $tuple)));
                $i = 1;
                foreach ($batch as $row) foreach ($cols as $c) {
                    $v = $row[$c['column_name']];
                    if ($c['data_type'] === 'bytea' && $v !== null) $insert->bindValue($i++, $v, PDO::PARAM_LOB);
                    else $insert->bindValue($i++, $v, $v === null ? PDO::PARAM_NULL : (is_bool($v) ? PDO::PARAM_BOOL : PDO::PARAM_STR));
                }
                $insert->execute();
                $batch = [];
            };
            $read = $src->query('SELECT ' . implode(', ', $names) . " FROM hashcod_minired.$t ORDER BY 1");
            while ($row = $read->fetch()) {
                foreach ($row as $k => $v) if (is_resource($v)) $row[$k] = stream_get_contents($v);
                $batch[] = $row;
                if (count($batch) >= $per) $flush();
            }
            $flush();
            foreach ($cols as $c) if ($c['is_identity'] === 'YES') {
                $seq = $dst->query("SELECT pg_get_serial_sequence('hashcod_minired.$t', '{$c['column_name']}')")->fetchColumn();
                if (is_string($seq)) $dst->exec("SELECT setval('$seq', GREATEST((SELECT COALESCE(MAX({$c['column_name']}), 0) FROM hashcod_minired.$t), 1), (SELECT COUNT(*) > 0 FROM hashcod_minired.$t))");
            }
        }
        foreach ($tables as $t) {
            $n = (int)$dst->query("SELECT COUNT(*) FROM hashcod_minired.$t")->fetchColumn();
            if ($n !== $counts[$t]) throw new RuntimeException("$t tiene $n filas en el destino y {$counts[$t]} en el origen");
        }
        // the models, byte for byte (active ones and, when it exists, the whole Admin › MRN history)
        $sum = fn(PDO $p) => (string)$p->query("SELECT COALESCE(md5(string_agg(md5(model), ',' ORDER BY owner_id)), '') FROM hashcod_minired.active_pairs")->fetchColumn();
        if ($sum($dst) !== $sum($src)) throw new RuntimeException('los modelos no son idénticos en el destino');
        if ($history) {
            $all = fn(PDO $p) => (string)$p->query("SELECT COALESCE(md5(string_agg(id::text || md5(model) || origen || owner_id::text, ',' ORDER BY id)), '') FROM hashcod_minired.models")->fetchColumn();
            if ($all($dst) !== $all($src)) throw new RuntimeException('el historial de MRN no es idéntico en el destino');
        } else {
            $dst->exec((string)file_get_contents(__DIR__ . '/../minired-runtime/schema.sql'));   // registra las MRN activas copiadas
        }
        $dst->exec("COMMENT ON SCHEMA hashcod_minired IS " . $dst->quote('moved_from ' . $label($from) . ' · ' . gmdate('Y-m-d H:i:s') . ' UTC · counts=' . json_encode($counts)));
        $dst->commit();
    } catch (Throwable $e) {
        if ($dst->inTransaction()) $dst->rollBack();
        $fail($e->getMessage() . ' (el destino quedó como estaba)');
    }
    $say('MINI RED MOVIDA: ' . array_sum($counts) . ' filas copiadas y verificadas, modelos idénticos byte a byte'
        . ($history ? ', historial de MRN incluido (' . $counts['models'] . ')' : ', MRN activas registradas en el historial') . '. El origen no se tocó.');
}

