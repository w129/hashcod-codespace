<?php
declare(strict_types=1);

require_once __DIR__ . '/shared-kv.php';
require_once __DIR__ . '/secrets.php';

const JUPYTER_STORAGE_NS = 'jupyter_account_v1';
const JUPYTER_STORAGE_FILE_LIMIT = 12 * 1024 * 1024;
const JUPYTER_STORAGE_ACCOUNT_LIMIT = 96 * 1024 * 1024;

function jupyterStorageReply(int $status, array $body): void {
    http_response_code($status);
    echo json_encode($body, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
}

function jupyterStorageServe(): void {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    $method = $_SERVER['REQUEST_METHOD'] ?? '';
    if (!in_array($method, ['GET', 'POST'], true)) {
        header('Allow: GET, POST');
        jupyterStorageReply(405, ['error' => 'Método no permitido.']);
        return;
    }

    // A packaged offline desktop runtime has a separate loopback origin.
    if (getenv('HASHCOD_DESKTOP') === '1' && $method === 'GET') {
        jupyterStorageReply(200, ['mode' => 'desktop']);
        return;
    }

    $session = hashcodAuthSession();
    if (!$session || !empty($session['guestUntil'])) {
        jupyterStorageReply(401, ['error' => 'Inicia sesión con tu cuenta de Hashcod.']);
        return;
    }
    $owner = $session['uid'];
    $binding = hash('sha256', 'jupyter-account:' . $owner);
    if ($method === 'GET') {
        jupyterStorageReply(200, ['mode' => 'account', 'workspace' => $binding]);
        return;
    }
    if (!mldsaOriginAllowed() || ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') === 'cross-site'
        || strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '')[0])) !== 'application/json') {
        jupyterStorageReply(403, ['error' => 'Origen no permitido.']);
        return;
    }
    if (!hash_equals($binding, $_SERVER['HTTP_X_HASHCOD_JUPYTER_WORKSPACE'] ?? '')) {
        jupyterStorageReply(409, ['error' => 'La cuenta cambió. Recarga Jupyter MFA antes de continuar.']);
        return;
    }

    try {
        $raw = file_get_contents('php://input', false, null, 0, JUPYTER_STORAGE_FILE_LIMIT + 1);
        if ($raw === false || strlen($raw) > JUPYTER_STORAGE_FILE_LIMIT) {
            jupyterStorageReply(413, ['error' => 'El archivo supera el límite de 12 MiB por operación.']);
            return;
        }
        $body = json_decode($raw, false, 512, JSON_THROW_ON_ERROR);
        if (!$body instanceof stdClass) throw new InvalidArgumentException();
        $result = jupyterStorageOperation($owner, $body);
        jupyterStorageReply(200, ['value' => $result]);
    } catch (InvalidArgumentException | JsonException $e) {
        jupyterStorageReply(400, ['error' => 'Operación de almacenamiento inválida.']);
    } catch (OverflowException $e) {
        jupyterStorageReply(413, ['error' => 'El espacio de Jupyter MFA de esta cuenta alcanzó su límite.']);
    } catch (Throwable $e) {
        error_log('jupyter account storage unavailable: ' . get_class($e));
        jupyterStorageReply(503, ['error' => 'El almacenamiento de tu cuenta no está disponible.']);
    }
}

function jupyterStorageOperation(string $owner, stdClass $body): mixed {
    $store = $body->store ?? null;
    $op = $body->op ?? null;
    if (!in_array($store, ['files', 'checkpoints', 'counters'], true)
        || !in_array($op, ['get', 'put', 'remove', 'clear', 'keys', 'list', 'next'], true)
        || ($store === 'counters' && !in_array($op, ['next', 'clear'], true))
        || ($store !== 'counters' && $op === 'next')
        || ($op === 'list' && $store !== 'files')) throw new InvalidArgumentException();
    $prefix = $owner . ':' . $store . ':';
    $rangeEnd = substr($prefix, 0, -1) . ';';
    $path = $body->key ?? '';
    if (!is_string($path) || strlen($path) > 512 || preg_match('/[\x00-\x1f\x7f]/', $path)
        || (in_array($op, ['get', 'put', 'remove', 'next'], true) && $path === '')
        || ($op === 'next' && !in_array($path, ['file', 'directory', 'notebook'], true))) throw new InvalidArgumentException();
    $key = $prefix . $path;
    $pdo = sharedKvPdo();

    if ($op === 'keys' || $op === 'list') {
        $columns = $op === 'list' ? "k, split_part(v, chr(10), 1) AS metadata" : 'k';
        $st = $pdo->prepare("SELECT $columns FROM hc_kv WHERE ns = ? AND k COLLATE \"C\" >= ? AND k COLLATE \"C\" < ? ORDER BY k");
        $st->execute([JUPYTER_STORAGE_NS, $prefix, $rangeEnd]);
        $items = [];
        while ($row = $st->fetch(PDO::FETCH_ASSOC)) {
            $path = substr($row['k'], strlen($prefix));
            $items[] = $op === 'list' ? [$path, json_decode($row['metadata'], false, 512, JSON_THROW_ON_ERROR)] : $path;
        }
        return $items;
    }
    if ($op === 'get') {
        $row = jupyterStorageRow($pdo, $key);
        if ($row === null) return null;
        $encrypted = explode("\n", $row, 2)[1] ?? '';
        if (!str_starts_with($encrypted, 'l8e1:')) throw new RuntimeException('Invalid storage record');
        $binding = hash_hmac('sha256', $key, secretsDataKey(), true);
        return json_decode(secretsDecrypt($encrypted, $binding), false, 512, JSON_THROW_ON_ERROR);
    }
    if ($op === 'next') {
        $st = $pdo->prepare("INSERT INTO hc_kv(ns,k,v,updated_at) VALUES (?,?,'0',?) ON CONFLICT (ns,k)
            DO UPDATE SET v = (hc_kv.v::integer + 1)::text, updated_at = EXCLUDED.updated_at RETURNING v");
        $st->execute([JUPYTER_STORAGE_NS, $key, time()]);
        return (int)$st->fetchColumn() - 1;
    }
    if ($op === 'clear' || $op === 'remove') {
        $sql = $op === 'clear' ? 'k COLLATE "C" >= ? AND k COLLATE "C" < ?' : 'k = ?';
        $st = $pdo->prepare("DELETE FROM hc_kv WHERE ns = ? AND $sql");
        $st->execute($op === 'clear' ? [JUPYTER_STORAGE_NS, $prefix, $rangeEnd] : [JUPYTER_STORAGE_NS, $key]);
        return null;
    }

    $value = $body->value ?? null;
    $metadata = '';
    if ($store === 'files') {
        if (!$value instanceof stdClass || ($value->path ?? null) !== $path || !is_string($value->name ?? null)
            || !in_array($value->type ?? null, ['file', 'directory', 'notebook'], true)) throw new InvalidArgumentException();
        $metadata = json_encode([
            'path' => $path, 'name' => $value->name, 'type' => $value->type,
            'created' => $value->created ?? '', 'last_modified' => $value->last_modified ?? '',
            'format' => $value->format ?? null, 'mimetype' => $value->mimetype ?? null,
            'writable' => $value->writable ?? true, 'size' => $value->size ?? null, 'content' => null,
        ], JSON_THROW_ON_ERROR);
        if (strlen($metadata) > 4096) throw new InvalidArgumentException();
    } elseif (!is_array($value)) throw new InvalidArgumentException();
    $binding = hash_hmac('sha256', $key, secretsDataKey(), true);
    $encrypted = secretsEncrypt(json_encode($value, JSON_THROW_ON_ERROR), $binding);
    if ($encrypted === '') throw new RuntimeException('Storage encryption failed');
    $row = $metadata . "\n" . $encrypted;
    $pdo->beginTransaction();
    try {
        $pdo->prepare('SELECT pg_advisory_xact_lock(hashtext(?), hashtext(?))')->execute([JUPYTER_STORAGE_NS, $owner]);
        $st = $pdo->prepare('SELECT COALESCE(SUM(octet_length(v)), 0), COUNT(*) FROM hc_kv WHERE ns = ? AND k COLLATE "C" >= ? AND k COLLATE "C" < ? AND k <> ?');
        $st->execute([JUPYTER_STORAGE_NS, $owner . ':', $owner . ';', $key]);
        [$bytes, $count] = $st->fetch(PDO::FETCH_NUM);
        if ((int)$bytes + strlen($row) > JUPYTER_STORAGE_ACCOUNT_LIMIT || (int)$count >= 3000) throw new OverflowException();
        $pdo->prepare('INSERT INTO hc_kv(ns,k,v,updated_at) VALUES (?,?,?,?) ON CONFLICT (ns,k) DO UPDATE SET v = EXCLUDED.v, updated_at = EXCLUDED.updated_at')
            ->execute([JUPYTER_STORAGE_NS, $key, $row, time()]);
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        throw $e;
    }
    return null;
}

function jupyterStorageRow(PDO $pdo, string $key): ?string {
    $st = $pdo->prepare('SELECT v FROM hc_kv WHERE ns = ? AND k = ?');
    $st->execute([JUPYTER_STORAGE_NS, $key]);
    $row = $st->fetchColumn();
    return is_string($row) ? $row : null;
}
