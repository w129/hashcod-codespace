<?php
/**
 * One-time, idempotent migration of the constancia database from SQLite to PostgreSQL (needed before running 2+ instances).
 *
 *   HASHCOD_SEAL_DATABASE_URL=postgres://user:pass@host:5432/db php scripts/constancia-migrate-to-postgres.php [--source /path/constancias.sqlite] [--dry-run]
 *
 * Copies the ledger (with its original positions and hashes), every certificate, the numbering counters and the public anchors, then
 * verifies the hash chain on PostgreSQL. Refuses to run if PostgreSQL already holds ledger rows (never merges or overwrites evidence).
 * The SQLite file is only read; keep it as a backup. Afterwards set HASHCOD_SEAL_DATABASE_URL in the service and redeploy.
 */
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/../constancia-lib.php';

$args = array_slice($argv, 1);
$opt = function (string $n) use ($args): ?string { $i = array_search($n, $args, true); return $i !== false ? ($args[$i + 1] ?? null) : null; };
$dry = in_array('--dry-run', $args, true);
$fail = function (string $m): never { fwrite(STDERR, $m . "\n"); exit(1); };

$pgUrl = constanciaDbUrl();
if ($pgUrl === '') $fail('Define HASHCOD_SEAL_DATABASE_URL (postgres://...) with the destination database.');
$source = $opt('--source') ?? (constanciaEnv('HASHCOD_SEAL_DB', '') ?: constanciaDataDir() . '/constancias.sqlite');
if (!is_readable($source)) $fail("No se puede leer el SQLite de origen: $source");

$src = new PDO('sqlite:' . $source, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
if (constanciaLedgerCheck($src) !== null) $fail('El libro de origen no pasa su cadena de hashes: no se migra evidencia dañada.');
$dst = constanciaOpenPg($pgUrl);
if ((int)$dst->query('SELECT COUNT(*) FROM ledger')->fetchColumn() > 0) $fail('PostgreSQL ya tiene filas en el libro: no se mezcla ni se sobrescribe.');

$ledger = $src->query('SELECT seq, entry_json, prev_hash, entry_hash, created_at FROM ledger ORDER BY seq')->fetchAll();
$rows = $src->query('SELECT * FROM constancias ORDER BY year, seq')->fetchAll();
$counters = $src->query('SELECT year, last FROM counters')->fetchAll();
$hasAnchors = (bool)$src->query("SELECT name FROM sqlite_master WHERE type='table' AND name='ledger_anchors'")->fetchColumn();
$anchors = $hasAnchors ? $src->query('SELECT * FROM ledger_anchors ORDER BY id')->fetchAll() : [];
echo json_encode(['source' => $source, 'ledger' => count($ledger), 'constancias' => count($rows), 'counters' => count($counters), 'anchors' => count($anchors), 'dryRun' => $dry]), "\n";
if ($dry) exit(0);

constanciaBegin($dst);
try {
    $il = $dst->prepare('INSERT INTO ledger (seq, entry_json, prev_hash, entry_hash, created_at) VALUES (?,?,?,?,?)');
    foreach ($ledger as $l) $il->execute([(int)$l['seq'], $l['entry_json'], $l['prev_hash'], $l['entry_hash'], (int)$l['created_at']]);
    if (constanciaLedgerCheck($dst) !== null) throw new RuntimeException('la cadena de hashes no se conserva en PostgreSQL');
    if ($rows) {
        $cols = array_keys($rows[0]);
        $ic = $dst->prepare('INSERT INTO constancias (' . implode(',', $cols) . ') VALUES (' . implode(',', array_fill(0, count($cols), '?')) . ')');
        foreach ($rows as $r) {
            $vals = [];
            foreach ($cols as $c) $vals[] = in_array($c, CONSTANCIA_BLOB_COLUMNS, true) ? constanciaBlobIn($dst, $r[$c] === null ? null : (string)$r[$c]) : $r[$c];
            $ic->execute($vals);
        }
    }
    $ik = $dst->prepare('INSERT INTO counters (year, last) VALUES (?,?) ON CONFLICT(year) DO UPDATE SET last=GREATEST(counters.last, excluded.last)');
    foreach ($counters as $c) $ik->execute([(int)$c['year'], (int)$c['last']]);
    if ($anchors) {
        $ia = $dst->prepare('INSERT INTO ledger_anchors (ledger_seq, head_hash, head_json, fingerprint, anchors_json, tsr_primary, tsr_external, created_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING');
        foreach ($anchors as $a) $ia->execute([(int)$a['ledger_seq'], $a['head_hash'], $a['head_json'], $a['fingerprint'], $a['anchors_json'], constanciaBlobIn($dst, (string)$a['tsr_primary']), constanciaBlobIn($dst, $a['tsr_external'] === null ? null : (string)$a['tsr_external']), (int)$a['created_at']]);
    }
    $dst->exec('COMMIT');
} catch (Throwable $e) { $dst->exec('ROLLBACK'); $fail('Migración revertida: ' . $e->getMessage()); }

$check = ['ledger' => (int)$dst->query('SELECT COUNT(*) FROM ledger')->fetchColumn(), 'constancias' => (int)$dst->query('SELECT COUNT(*) FROM constancias')->fetchColumn(), 'chainOk' => constanciaLedgerCheck($dst) === null];
if ($check['ledger'] !== count($ledger) || $check['constancias'] !== count($rows) || !$check['chainOk']) $fail('Verificación fallida: ' . json_encode($check));
echo json_encode(['migrated' => true] + $check), "\n";
