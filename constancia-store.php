<?php
/**
 * Constancia durability: the issuer key is created automatically and every issued certificate is mirrored off the container.
 *
 *  - Issuer key: HASHCOD_SEAL_ED25519_SEED_B64 wins. Otherwise a random Ed25519 seed is generated on first use and kept in
 *    data_storage/constancia/issuer.seed (0600). Its public key is published in /.well-known/did.json together with every key this
 *    platform has ever generated (keys.json, public data only), so older certificates keep verifying after a key is replaced.
 *  - Mirror: after each issuance or revocation the certificate row (+ the append-only ledger) is written to Supabase Storage
 *    (constancia/…). When the local database is empty (new container, no volume) it is rebuilt from that mirror, ledger first, so
 *    numbers keep counting and the hash chain stays intact. The seed is mirrored only encrypted with the platform data key.
 *  Everything here is best-effort and silent when Supabase is not configured; nothing weakens the signature or ledger checks.
 */

const CONSTANCIA_MIRROR_PREFIX = 'constancia/';

function constanciaMirrorReady(): bool {
    if (isset($GLOBALS['CONSTANCIA_MIRROR_TEST'])) return true;   // test seam: an array standing in for Supabase Storage
    static $ready = null;
    if ($ready !== null) return $ready;
    try {
        if (!function_exists('supabaseConfig') && is_file(__DIR__ . '/supabase.php')) require_once __DIR__ . '/supabase.php';
        $ready = function_exists('supabaseConfig') && function_exists('supabaseStorageUploadJson') && !empty(supabaseConfig()['configured']);
    } catch (Throwable $e) { $ready = false; }
    return $ready;
}

function constanciaMirrorPut(string $path, $data): bool {
    if (!constanciaMirrorReady()) return false;
    if (isset($GLOBALS['CONSTANCIA_MIRROR_TEST'])) { $GLOBALS['CONSTANCIA_MIRROR_TEST'][$path] = json_decode(json_encode($data), true); return true; }
    try {
        $res = supabaseStorageUploadJson(CONSTANCIA_MIRROR_PREFIX . $path, $data);
        return !empty($res['ok']);
    } catch (Throwable $e) { error_log('constancia mirror put ' . $path . ': ' . $e->getMessage()); return false; }
}

/** Returns the decoded JSON object or null (missing, unreachable or invalid). */
function constanciaMirrorGet(string $path) {
    if (!constanciaMirrorReady()) return null;
    if (isset($GLOBALS['CONSTANCIA_MIRROR_TEST'])) return $GLOBALS['CONSTANCIA_MIRROR_TEST'][$path] ?? null;
    try {
        $res = supabaseStorageDownloadJson(CONSTANCIA_MIRROR_PREFIX . $path);
        return !empty($res['ok']) ? $res['data'] : null;
    } catch (Throwable $e) { return null; }
}

/* ---------- automatic issuer key ---------- */

function constanciaEnvSeedConfigured(): bool {
    return strlen((string)base64_decode(constanciaEnv('HASHCOD_SEAL_ED25519_SEED_B64'), true)) === SODIUM_CRYPTO_SIGN_SEEDBYTES;
}

function constanciaPublicKeysPath(): string { return constanciaDataDir() . '/keys.json'; }

/** Every public key this platform generated: [{id, publicKeyMultibase}]. Restored from the mirror when the local file is missing. */
function constanciaPublicKeys(): array {
    $path = constanciaPublicKeysPath();
    $rows = is_readable($path) ? json_decode((string)file_get_contents($path), true) : null;
    if (!is_array($rows)) {
        $mirror = constanciaMirrorGet('keys.json');
        $rows = is_array($mirror) ? $mirror : [];
        if ($rows) @file_put_contents($path, json_encode($rows, JSON_UNESCAPED_SLASHES), LOCK_EX);
    }
    return array_values(array_filter($rows, fn($r) => is_array($r) && preg_match('/^[A-Za-z0-9._-]{3,60}$/', (string)($r['id'] ?? '')) && constanciaPublicKeyFromMultikey((string)($r['publicKeyMultibase'] ?? '')) !== null));
}

function constanciaAutoKeyId(string $publicKey): string { return 'auto-' . substr(hash('sha256', $publicKey), 0, 10); }

/** The auto-generated issuer keypair (created on first use), or null when sodium is unavailable or the data dir is not writable. */
function constanciaAutoKeypair(): ?string {
    static $pair = false;
    if ($pair !== false) return $pair;
    $pair = null;
    if (!function_exists('sodium_crypto_sign_seed_keypair')) return null;
    $file = constanciaDataDir() . '/issuer.seed';
    $seed = is_readable($file) ? base64_decode(trim((string)file_get_contents($file)), true) : false;
    if (!is_string($seed) || strlen($seed) !== SODIUM_CRYPTO_SIGN_SEEDBYTES) {
        $seed = null;
        $mirror = constanciaMirrorGet('issuer.seed.enc');                       // a replaced container: take the key back
        if (is_array($mirror) && isset($mirror['enc']) && function_exists('secretsDecrypt')) {
            try { $plain = base64_decode((string)secretsDecrypt((string)$mirror['enc']), true); } catch (Throwable $e) { $plain = false; }
            if (is_string($plain) && strlen($plain) === SODIUM_CRYPTO_SIGN_SEEDBYTES) $seed = $plain;
        }
        $fresh = $seed === null;
        if ($fresh) $seed = random_bytes(SODIUM_CRYPTO_SIGN_SEEDBYTES);
        $handle = @fopen($file, 'c+');
        if (!$handle) return null;
        flock($handle, LOCK_EX);
        $current = base64_decode(trim((string)stream_get_contents($handle)), true);   // another request may have created it meanwhile
        if (is_string($current) && strlen($current) === SODIUM_CRYPTO_SIGN_SEEDBYTES) { $seed = $current; $fresh = false; }
        else { ftruncate($handle, 0); rewind($handle); fwrite($handle, base64_encode($seed) . "\n"); fflush($handle); @chmod($file, 0600); }
        flock($handle, LOCK_UN); fclose($handle);
        $kp = sodium_crypto_sign_seed_keypair($seed);
        $public = sodium_crypto_sign_publickey($kp);
        $keys = constanciaPublicKeys();
        $id = constanciaAutoKeyId($public);
        if (!array_filter($keys, fn($k) => $k['id'] === $id)) {
            $keys[] = ['id' => $id, 'publicKeyMultibase' => constanciaMultikey($public), 'active' => true];
            @file_put_contents(constanciaPublicKeysPath(), json_encode($keys, JSON_UNESCAPED_SLASHES), LOCK_EX);
            constanciaMirrorPut('keys.json', $keys);
        }
        if ($fresh && function_exists('secretsEncrypt')) {
            try { constanciaMirrorPut('issuer.seed.enc', ['enc' => secretsEncrypt(base64_encode($seed)), 'keyId' => $id]); } catch (Throwable $e) { error_log('constancia seed mirror: ' . $e->getMessage()); }
        }
    }
    return $pair = sodium_crypto_sign_seed_keypair($seed);
}

/* ---------- certificate mirror ---------- */

const CONSTANCIA_MIRROR_LEDGER_ONLY = 'ledger-only';

function constanciaPendingPath(): string { return constanciaDataDir() . '/mirror-pending.json'; }

function constanciaPendingList(): array {
    $rows = is_readable(constanciaPendingPath()) ? json_decode((string)file_get_contents(constanciaPendingPath()), true) : [];
    return is_array($rows) ? array_values(array_unique(array_filter($rows, 'is_string'))) : [];
}
function constanciaPendingSave(array $list): void { @file_put_contents(constanciaPendingPath(), json_encode(array_values(array_unique($list))), LOCK_EX); }

function constanciaMirrorEncodeRow(array $row): array {
    foreach (['tsa_reply', 'cod'] as $blob) $row[$blob] = base64_encode((string)$row[$blob]);
    return $row;
}

/** Queues the certificate durably, then mirrors it after the response is sent (inline under the CLI, e.g. tests and cron). */
function constanciaMirrorLater(string $number): void {
    $pending = constanciaPendingList();
    if (!in_array($number, $pending, true)) { $pending[] = $number; constanciaPendingSave($pending); }
    if (PHP_SAPI !== 'cli') { if (!function_exists('hashcodAfter')) require_once __DIR__ . '/backend-runtime.php'; hashcodAfter(fn() => constanciaMirrorCertificate(constanciaDb(), $number)); return; }
    constanciaMirrorCertificate(constanciaDb(), $number);
}

/** Writes this certificate and the whole ledger to the mirror; on failure keeps the number queued so the next call retries. */
function constanciaMirrorCertificate(PDO $pdo, string $number): bool {
    $pending = constanciaPendingList();
    if (!in_array($number, $pending, true)) $pending[] = $number;
    constanciaPendingSave($pending);
    if (!constanciaMirrorReady()) return false;
    $ok = true;
    foreach ($pending as $n) {
        if ($n === CONSTANCIA_MIRROR_LEDGER_ONLY) continue;
        $st = $pdo->prepare('SELECT * FROM constancias WHERE number = ?');
        $st->execute([$n]);
        $row = constanciaRowOut($pdo, $st->fetch());
        if ($row && !constanciaMirrorPut('c/' . $n . '.json', constanciaMirrorEncodeRow($row))) { $ok = false; continue; }
        $pending = array_values(array_diff($pending, [$n]));
    }
    $ledger = $pdo->query('SELECT seq, entry_json, prev_hash, entry_hash, created_at FROM ledger ORDER BY seq')->fetchAll();
    if (!constanciaMirrorPut('ledger.json', $ledger)) {
        $ok = false;
        $pending[] = CONSTANCIA_MIRROR_LEDGER_ONLY;
    } else {
        $pending = array_values(array_diff($pending, [CONSTANCIA_MIRROR_LEDGER_ONLY]));
    }
    constanciaPendingSave($ok ? [] : $pending);
    return $ok && !$pending;
}

/** Rebuilds an empty local database from the mirror (ledger first, then every certificate it names). Returns restored certificates. */
function constanciaRestoreFromMirror(PDO $pdo): int {
    if (!constanciaMirrorReady()) return 0;
    $ledger = constanciaMirrorGet('ledger.json');
    if (!is_array($ledger) || !$ledger) return 0;
    $rows = [];
    foreach ($ledger as $entry) {
        $e = json_decode((string)($entry['entry_json'] ?? ''), true);
        if (is_array($e) && ($e['event'] ?? '') === 'issued' && preg_match('/^HC-\d{4}-\d{6}$/', (string)($e['number'] ?? ''))) {
            $row = constanciaMirrorGet('c/' . $e['number'] . '.json');
            if (is_array($row) && ($row['number'] ?? '') === $e['number']) $rows[] = $row;
        }
    }
    constanciaBegin($pdo);
    try {
        if ((int)$pdo->query('SELECT COUNT(*) FROM ledger')->fetchColumn() > 0) { $pdo->exec('ROLLBACK'); return 0; }   // someone restored/issued first
        $insertLedger = $pdo->prepare('INSERT INTO ledger (seq, entry_json, prev_hash, entry_hash, created_at) VALUES (?,?,?,?,?)');
        foreach ($ledger as $l) $insertLedger->execute([(int)$l['seq'], $l['entry_json'], $l['prev_hash'], $l['entry_hash'], (int)$l['created_at']]);
        if (constanciaLedgerCheck($pdo) !== null) { $pdo->exec('ROLLBACK'); error_log('constancia restore: mirrored ledger fails its hash chain'); return 0; }
        $cols = ['number', 'year', 'seq', 'credential_id', 'holder_type', 'holder_name', 'holder_tax_id_enc', 'holder_did', 'asset_name', 'asset_type', 'version', 'description', 'license', 'ai_use', 'visibility', 'digest', 'merkle_root', 'manifest_json', 'credential_json', 'fingerprint', 'tsa_reply', 'tsa_gen_time', 'tsa_name', 'tsa_url', 'anchors_json', 'seal_seed', 'template_version', 'ledger_hash', 'cod', 'status', 'revoked_at', 'revoke_reason', 'created_at'];
        $insert = $pdo->prepare('INSERT INTO constancias (' . implode(',', $cols) . ') VALUES (' . implode(',', array_fill(0, count($cols), '?')) . ') ON CONFLICT DO NOTHING');
        $count = 0;
        foreach ($rows as $row) {
            $values = [];
            foreach ($cols as $c) $values[] = in_array($c, ['tsa_reply', 'cod'], true) ? constanciaBlobIn($pdo, base64_decode((string)($row[$c] ?? ''), true) ?: '') : ($row[$c] ?? null);
            $insert->execute($values);
            $count += $insert->rowCount();
            $pdo->prepare(constanciaCounterMaxSql($pdo))->execute([(int)$row['year'], (int)$row['seq']]);
        }
        $pdo->exec('COMMIT');
        return $count;
    } catch (Throwable $e) { $pdo->exec('ROLLBACK'); error_log('constancia restore: ' . $e->getMessage()); return 0; }
}

/** Called once per process when the database is opened: restores an empty database and retries queued mirror writes. */
function constanciaStoreMaintenance(PDO $pdo): void {
    static $done = [];
    $key = constanciaDbUrl() !== '' ? 'pg:' . substr(hash('sha256', constanciaDbUrl()), 0, 12) : (string)(constanciaEnv('HASHCOD_SEAL_DB', '') ?: 'default');
    if (isset($done[$key])) return;
    $done[$key] = true;
    try {
        if ((int)$pdo->query('SELECT COUNT(*) FROM ledger')->fetchColumn() === 0) constanciaRestoreFromMirror($pdo);
        elseif (constanciaPendingList()) constanciaMirrorCertificate($pdo, constanciaPendingList()[0]);
    } catch (Throwable $e) { error_log('constancia maintenance: ' . $e->getMessage()); }
}
