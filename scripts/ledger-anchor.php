<?php
/**
 * Ledger anchor CLI (cron-safe, idempotent).
 *   php scripts/ledger-anchor.php             sign + time-stamp the current ledger head if it is not anchored yet
 *   php scripts/ledger-anchor.php --verify <anchor.json> [--did did.json] [--ca ca-bundle.pem] [--ledger constancias.sqlite|postgres://...]
 *       verifies a published anchor (GET /api/constancia/ledger-head) offline; exit 0 only when signature, fingerprint and TSA token hold
 */
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/../constancia-lib.php';

$args = array_slice($argv, 1);
$opt = function (string $name) use ($args): ?string { $i = array_search($name, $args, true); return $i !== false ? ($args[$i + 1] ?? null) : null; };

if (in_array('--verify', $args, true)) {
    $file = $opt('--verify');
    $published = is_string($file) && is_readable($file) ? json_decode((string)file_get_contents($file), true) : null;
    if (!is_array($published)) { fwrite(STDERR, "No se pudo leer el ancla: php scripts/ledger-anchor.php --verify anchor.json --did did.json [--ca bundle.pem] [--ledger db.sqlite]\n"); exit(2); }
    $didFile = $opt('--did');
    $did = $didFile && is_readable($didFile) ? json_decode((string)file_get_contents($didFile), true) : null;
    if (!is_array($did)) { fwrite(STDERR, "Falta --did did.json (descárgalo de https://<dominio>/.well-known/did.json)\n"); exit(2); }
    $result = constanciaLedgerAnchorVerify($published, $did, $opt('--ca') ?? constanciaCaFile());
    if ($ledger = $opt('--ledger')) {
        $pdo = preg_match('#^postgres(ql)?://#', $ledger) ? constanciaOpenPg($ledger)
            : new PDO('sqlite:' . $ledger, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
        $result['checks']['ledger_contains_head'] = constanciaLedgerContainsHead($pdo, (array)($published['head'] ?? []));
        $result['ok'] = $result['ok'] && $result['checks']['ledger_contains_head'];
    }
    echo json_encode($result, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES), "\n";
    exit($result['ok'] ? 0 : 1);
}

try {
    $anchor = constanciaLedgerAnchor(constanciaDb());
    echo json_encode($anchor ? ['anchored' => true, 'ledgerSeq' => (int)$anchor['ledger_seq'], 'headHash' => $anchor['head_hash']] : ['anchored' => false, 'reason' => 'empty_ledger']), "\n";
} catch (Throwable $e) {
    fwrite(STDERR, 'ledger anchor: ' . $e->getMessage() . "\n");
    exit(1);
}
