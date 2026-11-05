<?php
declare(strict_types=1);
/**
 * Self-service constancia requests: a signed-in account (Hashcod Pro) sends what it wants sealed — the file's
 * SHA-512 computed in its browser (the file never travels), title, version, type, AI use and provenance, holder —
 * and the administrator issues it from the queue (the form is pre-filled; the constancia commits to that hash) or
 * rejects it with a reason. Validation is the same as the issuing form (constanciaValidateInput).
 */
require_once __DIR__ . '/constancia-lib.php';

const CONSTANCIA_REQUEST_MAX_PENDING = 5;     // per account
const CONSTANCIA_REQUEST_MAX_MONTH = 20;      // per account and calendar month (UTC)
const CONSTANCIA_REQUEST_STATES = ['pending' => 'Pendiente', 'issued' => 'Emitida', 'rejected' => 'Rechazada'];

function constanciaRequestSchema(PDO $pdo): void {
    static $done = [];
    if (isset($done[spl_object_id($pdo)])) return;
    $pdo->exec('CREATE TABLE IF NOT EXISTS seal_requests (id TEXT PRIMARY KEY, owner_uid TEXT NOT NULL, owner_email TEXT NOT NULL, payload_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT \'pending\', number TEXT, reason TEXT, created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL)');
    // when each account last looked at its requests: what changed after that is shown as «Novedades» in Mis constancias
    $pdo->exec('CREATE TABLE IF NOT EXISTS seal_request_seen (owner_uid TEXT PRIMARY KEY, seen_at BIGINT NOT NULL)');
    $done[spl_object_id($pdo)] = true;
}

/** Validates and stores a request. Returns [record] or throws InvalidArgumentException(json of field errors | message). */
function constanciaRequestCreate(PDO $pdo, string $uid, string $email, array $in): array {
    constanciaRequestSchema($pdo);
    // Same rules as the issuing form; the account declares authorship itself.
    $fields = ['holderType', 'holderName', 'holderDid', 'assetName', 'assetType', 'version', 'description', 'license', 'aiUse', 'aiProvenance', 'aiProvenanceFiles', 'visibility', 'declaration', 'digest', 'manifest'];
    $input = array_intersect_key($in, array_flip($fields));
    if (is_array($input['manifest'] ?? null) && count($input['manifest']) > 200) throw new InvalidArgumentException(json_encode(['asset' => 'too_many_files']));
    [$clean, $errors] = constanciaValidateInput($input);
    if ($errors) throw new InvalidArgumentException(json_encode($errors));
    $st = $pdo->prepare("SELECT COUNT(*) FROM seal_requests WHERE owner_uid = ? AND status = 'pending'");
    $st->execute([$uid]);
    if ((int)$st->fetchColumn() >= CONSTANCIA_REQUEST_MAX_PENDING) throw new InvalidArgumentException('Ya tienes ' . CONSTANCIA_REQUEST_MAX_PENDING . ' solicitudes pendientes. Espera a que se revisen.');
    $st = $pdo->prepare('SELECT COUNT(*) FROM seal_requests WHERE owner_uid = ? AND created_at >= ?');
    $st->execute([$uid, gmmktime(0, 0, 0, (int)gmdate('n'), 1, (int)gmdate('Y'))]);
    if ((int)$st->fetchColumn() >= CONSTANCIA_REQUEST_MAX_MONTH) throw new InvalidArgumentException('Has alcanzado las ' . CONSTANCIA_REQUEST_MAX_MONTH . ' solicitudes de este mes.');
    // Store what the validator accepted (canonical), never the raw browser JSON.
    $payload = ['holderType' => $clean['holderType'], 'holderName' => $clean['holderName'], 'holderDid' => $clean['holderDid'], 'assetName' => $clean['assetName'],
        'assetType' => $clean['assetType'], 'version' => $clean['version'], 'description' => $clean['description'], 'license' => $clean['license'],
        'aiUse' => $clean['aiUse'], 'aiProvenance' => $clean['aiProvenance'], 'aiProvenanceFiles' => $clean['aiProvenanceFiles'], 'visibility' => $clean['visibility'],
        'digest' => $clean['digest'], 'manifest' => $clean['manifest']];
    $id = constanciaUuid4(); $now = time();
    $pdo->prepare("INSERT INTO seal_requests (id, owner_uid, owner_email, payload_json, status, created_at, updated_at) VALUES (?,?,?,?, 'pending', ?, ?)")
        ->execute([$id, $uid, strtolower($email), json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $now, $now]);
    return ['id' => $id, 'status' => 'pending', 'createdAt' => $now];
}

function constanciaRequestOut(array $row, bool $admin): array {
    $p = json_decode((string)$row['payload_json'], true) ?: [];
    $out = ['id' => $row['id'], 'status' => $row['status'], 'statusLabel' => CONSTANCIA_REQUEST_STATES[$row['status']] ?? $row['status'], 'number' => $row['number'],
        'reason' => $row['reason'], 'createdAt' => (int)$row['created_at'], 'updatedAt' => (int)$row['updated_at'],
        'assetName' => $p['assetName'] ?? '', 'version' => $p['version'] ?? '', 'files' => is_array($p['manifest'] ?? null) ? count($p['manifest']) : 1];
    if ($admin) $out += ['ownerEmail' => $row['owner_email'], 'payload' => $p];
    return $out;
}

function constanciaRequestsForAccount(PDO $pdo, string $uid): array {
    constanciaRequestSchema($pdo);
    $seen = constanciaRequestsSeenAt($pdo, $uid);
    $st = $pdo->prepare('SELECT * FROM seal_requests WHERE owner_uid = ? ORDER BY created_at DESC LIMIT 50');
    $st->execute([$uid]);
    // «new»: resolved (issued or rejected) after the account last marked its updates as seen
    return array_map(fn($r) => constanciaRequestOut($r, false) + ['isNew' => $r['status'] !== 'pending' && (int)$r['updated_at'] > $seen],
        $st->fetchAll(PDO::FETCH_ASSOC));
}

/** How many of the account's requests were resolved (issued or rejected) after it last marked its updates as seen. */
function constanciaRequestsUnseen(PDO $pdo, string $uid): int {
    constanciaRequestSchema($pdo);
    $st = $pdo->prepare("SELECT COUNT(*) FROM seal_requests WHERE owner_uid = ? AND status <> 'pending' AND updated_at > ?");
    $st->execute([$uid, constanciaRequestsSeenAt($pdo, $uid)]);
    return (int)$st->fetchColumn();
}

function constanciaRequestsSeenAt(PDO $pdo, string $uid): int {
    constanciaRequestSchema($pdo);
    $st = $pdo->prepare('SELECT seen_at FROM seal_request_seen WHERE owner_uid = ?');
    $st->execute([$uid]);
    return (int)($st->fetchColumn() ?: 0);
}

/** The account has read its updates: everything resolved until now stops being «new». */
function constanciaRequestsMarkSeen(PDO $pdo, string $uid): int {
    constanciaRequestSchema($pdo);
    $now = time();
    $pdo->prepare('INSERT INTO seal_request_seen (owner_uid, seen_at) VALUES (?, ?) ON CONFLICT(owner_uid) DO UPDATE SET seen_at = excluded.seen_at')->execute([$uid, $now]);
    return $now;
}

function constanciaRequestsQueue(PDO $pdo): array {
    constanciaRequestSchema($pdo);
    return array_map(fn($r) => constanciaRequestOut($r, true),
        $pdo->query("SELECT * FROM seal_requests ORDER BY CASE WHEN status = 'pending' THEN 0 ELSE 1 END, created_at DESC LIMIT 100")->fetchAll(PDO::FETCH_ASSOC));
}

/** Admin: marks a pending request as issued (the constancia must exist, be vigente and commit to the requested hash) or rejected. */
function constanciaRequestResolve(PDO $pdo, string $id, string $action, string $value): array {
    constanciaRequestSchema($pdo);
    $st = $pdo->prepare('SELECT * FROM seal_requests WHERE id = ?');
    $st->execute([$id]);
    $row = $st->fetch(PDO::FETCH_ASSOC);
    if (!$row || $row['status'] !== 'pending') throw new InvalidArgumentException('La solicitud no existe o ya se resolvió.');
    if ($action === 'issued') {
        if (!preg_match('/^HC-\d{4}-\d{6}$/D', $value)) throw new InvalidArgumentException('Número de constancia incorrecto.');
        $c = $pdo->prepare('SELECT status, digest FROM constancias WHERE number = ?');
        $c->execute([$value]);
        $con = $c->fetch(PDO::FETCH_ASSOC);
        $p = json_decode((string)$row['payload_json'], true) ?: [];
        if (!$con || $con['status'] !== 'vigente' || !hash_equals((string)($p['digest'] ?? ''), (string)$con['digest'])) {
            throw new InvalidArgumentException('Esa constancia no existe, está revocada o no corresponde al archivo de la solicitud.');
        }
        $pdo->prepare("UPDATE seal_requests SET status = 'issued', number = ?, updated_at = ? WHERE id = ? AND status = 'pending'")->execute([$value, time(), $id]);
    } elseif ($action === 'reject') {
        $reason = trim(preg_replace('/[\x00-\x1f\x7f]/u', ' ', $value) ?? '');
        if (mb_strlen($reason) < 3 || mb_strlen($reason) > 300) throw new InvalidArgumentException('Indica un motivo (3-300 caracteres).');
        $pdo->prepare("UPDATE seal_requests SET status = 'rejected', reason = ?, updated_at = ? WHERE id = ? AND status = 'pending'")->execute([$reason, time(), $id]);
    } else throw new InvalidArgumentException('Acción desconocida.');
    $st->execute([$id]);
    return constanciaRequestOut($st->fetch(PDO::FETCH_ASSOC), true);
}
