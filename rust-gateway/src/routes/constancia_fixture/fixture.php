<?php
// Builds a constancia ledger for the parity tests: three sealed constancias (local RFC 3161 TSA), a revoked one, owners,
// a published project, a linked server, requests, OpenTimestamps rows, an HSC wallet, the hourly slot taken.
chdir(__DIR__);
require __DIR__ . '/constancia.php';
foreach (['constancia-requests', 'constancia-projects', 'constancia-server-links', 'constancia-ots', 'constancia-ledger-anchor', 'constancia-metrics', 'constancia-maintenance', 'constancia-hsc-ownership'] as $lib) require_once __DIR__ . "/$lib.php";
$uid = $argv[1];
$f = fn($c) => hash('sha512', $c);
$base = ['holderType' => 'persona_juridica', 'holderName' => 'Acme SRL', 'holderDid' => 'did:web:acme.example', 'assetName' => 'Modelo X', 'assetType' => 'model', 'version' => '1.0.0',
    'description' => 'Pruebas', 'aiUse' => 'assisted', 'visibility' => 'public', 'license' => 'MIT', 'declaration' => true, 'digest' => $f('a'),
    'aiProvenance' => ['generator' => 'Modelo «Ñ»', 'humanContribution' => 'Edición/ajustes']];
$r1 = constanciaSeal($base);
$r2 = constanciaSeal(['manifest' => [['path' => 'b.bin', 'sha512' => $f('b')], ['path' => 'a.bin', 'sha512' => $f('a2')], ['path' => '123', 'sha512' => $f('c')]],
    'assetType' => 'dataset', 'aiUse' => 'generated'] + $base);
$r3 = constanciaSeal(['visibility' => 'private', 'aiUse' => 'none'] + $base);
$r4 = constanciaSeal(['assetName' => 'Revocada'] + $base);
$r5 = constanciaSeal(['visibility' => 'private', 'assetName' => 'Privada sin servidor'] + $base);
$pdo = constanciaDb();
constanciaBegin($pdo);
constanciaLedgerAppend($pdo, ['event' => 'revoked', 'number' => $r4['number'], 'at' => '2026-01-02T03:04:05Z', 'reason' => 'prueba']);
$pdo->prepare("UPDATE constancias SET status='revocada', revoked_at=?, revoke_reason=? WHERE number=?")->execute(['2026-01-02T03:04:05Z', 'prueba', $r4['number']]);
$pdo->exec('COMMIT');
constanciaLedgerAnchorQuietly($pdo);
foreach ([$r1, $r2, $r3, $r4] as $r) constanciaAssignOwner($pdo, $r['number'], ['email' => 'ana@example.com', 'uid' => $uid]);
constanciaHscCommitOwnership($pdo, $r1['number'], ['action' => 'assign', 'to' => 'hsc1-' . str_repeat('ab', 32)]);
constanciaProjectSchema($pdo);
$now = time();
$pdo->prepare("INSERT INTO projects (number, owner_uid, slug, status, created_at, updated_at) VALUES (?,?,?,?,?,?)")->execute([$r1['number'], $uid, 'modelo-x', 'published', $now - 100, $now - 50]);
$pdo->prepare("INSERT INTO projects (number, owner_uid, slug, status, takedown_reason, created_at, updated_at) VALUES (?,?,?,?,?,?,?)")->execute([$r2['number'], $uid, 'lote-y', 'taken_down', 'denuncia', $now - 90, $now - 40]);
$pdo->prepare("INSERT INTO project_files (number, path, sha512, size, added_at) VALUES (?,?,?,?,?)")->execute([$r2['number'], 'a.bin', $f('a2'), 12, $now]);
$pdo->prepare("INSERT INTO project_usage (number, month, bytes, hits) VALUES (?,?,?,?)")->execute([$r1['number'], gmdate('Y-m'), 1234, 5]);
constanciaServerSchema($pdo);
$pdo->prepare("INSERT INTO constancia_servers (number, node_id, owner_uid, created_at) VALUES (?,?,?,?)")->execute([$r3['number'], 'n1', $uid, $now]);
constanciaRequestSchema($pdo);
$req = $pdo->prepare("INSERT INTO seal_requests (id, owner_uid, owner_email, payload_json, status, number, reason, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)");
$req->execute(['00000000-0000-4000-8000-000000000001', $uid, 'ana@example.com', json_encode(['assetName' => 'Uno', 'version' => '1', 'manifest' => [1, 2]]), 'pending', null, null, $now - 30, $now - 30]);
$req->execute(['00000000-0000-4000-8000-000000000002', $uid, 'ana@example.com', json_encode(['assetName' => 'Dos']), 'issued', $r1['number'], null, $now - 20, $now - 10]);
$req->execute(['00000000-0000-4000-8000-000000000003', $uid, 'ana@example.com', 'not json', 'rejected', null, 'motivo', $now - 15, $now - 5]);
constanciaOtsSchema($pdo);
$ots = $pdo->prepare("INSERT INTO ots_proofs (number, sha256, proof_b64, calendars, status, bitcoin_height, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)");
$ots->execute([$r1['number'], str_repeat('0', 64), base64_encode(CONSTANCIA_OTS_MAGIC . "\x01\x08" . str_repeat("\x11", 32) . "proof"), '[]', 'complete', 812345, $now - 10000, $now - 9000]);
$ots->execute([$r2['number'], str_repeat('1', 64), base64_encode(CONSTANCIA_OTS_MAGIC . "\x01\x08" . str_repeat("\x22", 32)), '[]', 'pending', null, $now - 100, $now]);
constanciaHitsSchema($pdo);
constanciaMaintenanceClaim($pdo);
file_put_contents(constanciaDataDir() . '/mirror-pending.json', '[]');
$row = constanciaRowByNumber($pdo, $r1['number']);
@mkdir(constanciaDataDir() . '/pdf', 0700, true);
file_put_contents(constanciaDataDir() . '/pdf/' . $r1['number'] . '.v2.' . substr($row['fingerprint'], 0, 16) . '.pdf', "%PDF-1.4 fixture\n");
echo json_encode([$r1['number'], $r2['number'], $r3['number'], $r4['number'], $r5['number']]);
