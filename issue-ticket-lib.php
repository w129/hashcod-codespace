<?php
declare(strict_types=1);
/**
 * Issue ticket (docs/ISSUE_TICKETS.md): un ticket sellado por cada archivo enviado a tokenizar.
 *
 * - Lo crea solo el servidor, dentro de la misma petición que guarda la solicitud (hashcod-tokenization.php, acción submit).
 *   El navegador nunca envía los datos del ticket: archivo, cuenta, día y hora salen del registro de archivos y de la sesión.
 * - Solo se añade. No hay ninguna función ni ruta para editar o borrar un ticket o un paso de su log, y la base de datos lo
 *   impide también: disparadores que rechazan UPDATE, DELETE y TRUNCATE (PostgreSQL) o UPDATE y DELETE (SQLite).
 * - Sello: HMAC-SHA256 (clave HKDF del secreto del servidor) sobre los datos del ticket; cada paso del log lleva el sello del
 *   anterior (el primero, el del ticket) y su propio HMAC. Si alguien cambia, quita o intercala algo en la base de datos, la
 *   comprobación (itkVerify) deja de cuadrar y la herramienta lo muestra como «Alterado».
 * Almacén: el PostgreSQL compartido (shared-kv.php, HASHCOD_STATE_DATABASE_URL) con sus propias tablas; sin él, un SQLite local.
 */
require_once __DIR__ . '/shared-kv.php';
require_once __DIR__ . '/mldsa-access.php';

const ITK_SCHEMA = '1';
const ITK_DDL_LOCK = 727017;
const ITK_KINDS = ['received', 'identity', 'file', 'queued', 'market', 'issued', 'status', 'constancia'];
const ITK_STATUS_LABELS = ['pending' => 'Pendiente', 'in_progress' => 'En proceso', 'delayed' => 'Retrasada', 'awaiting_payment' => 'Esperando pago', 'completed' => 'Completada'];

function itkMacKey(): string { return hash_hkdf('sha256', mldsaAccessSecret(), 32, 'hashcod-issue-ticket-v1'); }
function itkMac(array $fields): string { return hash_hmac('sha256', implode("\x1f", array_map('strval', $fields)), itkMacKey()); }

/** Número visible del ticket, derivado de su sello: TK-XXXXX-XXXXX. */
function itkNumber(string $seal): string { $h = strtoupper(substr($seal, 0, 10)); return 'TK-' . substr($h, 0, 5) . '-' . substr($h, 5, 5); }
function itkValidNumber(string $n): bool { return preg_match('/^TK-[0-9A-F]{5}-[0-9A-F]{5}$/D', $n) === 1; }

function itkSeal(array $t): string {
    return itkMac(['itk-v1', $t['request_id'], $t['owner_uid'], $t['owner_email'], $t['file_id'], $t['file_name'], $t['file_mime'], (int)$t['file_size'], (int)$t['created_at']]);
}
function itkEventHash(array $e, string $prev): string {
    return itkMac(['itk-ev-v1', (int)$e['n'], (int)$e['at_ms'], $e['kind'], $e['label'], $e['detail'], $prev]);
}

function itkPg(): bool { return sharedKvEnabled(); }

function itkPdo(): PDO {
    if (itkPg()) { $pdo = sharedKvPdo(); itkEnsurePg($pdo); return $pdo; }
    static $sqlite = null; static $path = '';
    $now = (string)(getenv('HASHCOD_ISSUE_TICKETS_DB') ?: __DIR__ . '/data_storage/issue-tickets/tickets.sqlite');
    if ($sqlite !== null && $path === $now) return $sqlite;
    if (!is_dir(dirname($now))) @mkdir(dirname($now), 0700, true);
    $pdo = new PDO('sqlite:' . $now, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
    $pdo->exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=30000; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;');
    $pdo->exec('CREATE TABLE IF NOT EXISTS hc_issue_tickets (seq INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT NOT NULL UNIQUE, request_id TEXT NOT NULL UNIQUE,
            owner_uid TEXT NOT NULL, owner_email TEXT NOT NULL, file_id TEXT NOT NULL, file_name TEXT NOT NULL, file_mime TEXT NOT NULL,
            file_size INTEGER NOT NULL, created_at INTEGER NOT NULL, seal TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS hc_issue_tickets_owner ON hc_issue_tickets (owner_uid, seq);
        CREATE TABLE IF NOT EXISTS hc_issue_ticket_events (request_id TEXT NOT NULL REFERENCES hc_issue_tickets(request_id), n INTEGER NOT NULL,
            at_ms INTEGER NOT NULL, kind TEXT NOT NULL, label TEXT NOT NULL, detail TEXT NOT NULL, prev TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (request_id, n));
        CREATE TRIGGER IF NOT EXISTS hc_issue_tickets_no_update BEFORE UPDATE ON hc_issue_tickets BEGIN SELECT RAISE(ABORT, "issue tickets are append-only"); END;
        CREATE TRIGGER IF NOT EXISTS hc_issue_tickets_no_delete BEFORE DELETE ON hc_issue_tickets BEGIN SELECT RAISE(ABORT, "issue tickets are append-only"); END;
        CREATE TRIGGER IF NOT EXISTS hc_issue_ticket_events_no_update BEFORE UPDATE ON hc_issue_ticket_events BEGIN SELECT RAISE(ABORT, "issue tickets are append-only"); END;
        CREATE TRIGGER IF NOT EXISTS hc_issue_ticket_events_no_delete BEFORE DELETE ON hc_issue_ticket_events BEGIN SELECT RAISE(ABORT, "issue tickets are append-only"); END;');
    $sqlite = $pdo; $path = $now;
    return $pdo;
}

/** Tablas, índice y disparadores de solo inserción en el PostgreSQL compartido (una vez por versión del esquema). */
function itkEnsurePg(PDO $pdo): void {
    static $done = false;
    if ($done) return;
    if ($pdo->query("SELECT v FROM schema_meta WHERE k='issue_tickets'")->fetchColumn() === ITK_SCHEMA) { $done = true; return; }
    $pdo->exec('SELECT pg_advisory_lock(' . ITK_DDL_LOCK . ')');
    try {
        if ($pdo->query("SELECT v FROM schema_meta WHERE k='issue_tickets'")->fetchColumn() !== ITK_SCHEMA) {
            $pdo->exec(file_get_contents(__DIR__ . '/config/issue-tickets-schema.sql'));
            $pdo->exec("INSERT INTO schema_meta (k, v) VALUES ('issue_tickets', '" . ITK_SCHEMA . "') ON CONFLICT (k) DO UPDATE SET v = excluded.v");
        }
    } finally { $pdo->exec('SELECT pg_advisory_unlock(' . ITK_DDL_LOCK . ')'); }
    $done = true;
}

/** Hora actual en milisegundos (los pasos del log se ordenan y muestran con ella). */
function itkNowMs(): int { return (int)floor(microtime(true) * 1000); }

function itkClean(string $s, int $max): string { return mb_substr(trim(preg_replace('/[\x00-\x1f\x7f]+/u', ' ', $s) ?? ''), 0, $max); }

/**
 * Emite el ticket de una solicitud con los pasos ya hechos. Idempotente: si la solicitud ya tiene ticket (un reintento o un
 * doble clic que el registro trató como la misma solicitud), devuelve el existente sin tocarlo.
 * $ticket: request_id, owner_uid, owner_email, file_id, file_name, file_mime, file_size, created_at (unix).
 * $steps: lista de [kind, label, detail, at_ms]. Devuelve el ticket guardado (itkPublic) o null si los datos no son válidos.
 */
function itkIssue(array $ticket, array $steps): ?array {
    $t = [
        'request_id' => itkClean((string)($ticket['request_id'] ?? ''), 80), 'owner_uid' => strtolower(itkClean((string)($ticket['owner_uid'] ?? ''), 64)),
        'owner_email' => itkClean((string)($ticket['owner_email'] ?? ''), 254), 'file_id' => itkClean((string)($ticket['file_id'] ?? ''), 120),
        'file_name' => itkClean((string)($ticket['file_name'] ?? ''), 220) ?: 'archivo', 'file_mime' => itkClean((string)($ticket['file_mime'] ?? ''), 160) ?: 'application/octet-stream',
        'file_size' => max(0, (int)($ticket['file_size'] ?? 0)), 'created_at' => (int)($ticket['created_at'] ?? time()),
    ];
    if ($t['request_id'] === '' || $t['owner_uid'] === '' || $t['file_id'] === '' || !$steps) return null;
    $t['seal'] = itkSeal($t);
    $t['number'] = itkNumber($t['seal']);
    $pdo = itkPdo();
    $pdo->beginTransaction();
    try {
        $exists = $pdo->prepare('SELECT 1 FROM hc_issue_tickets WHERE request_id = ?');
        $exists->execute([$t['request_id']]);
        if ($exists->fetchColumn()) { $pdo->rollBack(); return itkGet(itkNumberFor($t['request_id']) ?? '', null); }
        $pdo->prepare('INSERT INTO hc_issue_tickets (number, request_id, owner_uid, owner_email, file_id, file_name, file_mime, file_size, created_at, seal)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')->execute([$t['number'], $t['request_id'], $t['owner_uid'], $t['owner_email'], $t['file_id'], $t['file_name'], $t['file_mime'], $t['file_size'], $t['created_at'], $t['seal']]);
        $prev = $t['seal']; $n = 0; $last = 0;
        foreach ($steps as $s) {
            $last = max($last, (int)($s[3] ?? itkNowMs()));
            $prev = itkInsertEvent($pdo, $t['request_id'], ++$n, (string)$s[0], (string)$s[1], (string)($s[2] ?? ''), $last, $prev);
        }
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        // Dos peticiones a la vez para la misma solicitud: la otra ganó; se devuelve la suya.
        if ($e instanceof PDOException && ($found = itkNumberFor($t['request_id'])) !== null) return itkGet($found, null);
        throw $e;
    }
    return itkGet($t['number'], null);
}

function itkInsertEvent(PDO $pdo, string $request, int $n, string $kind, string $label, string $detail, int $atMs, string $prev): string {
    if (!in_array($kind, ITK_KINDS, true)) throw new InvalidArgumentException('issue_ticket_kind');
    $e = ['n' => $n, 'at_ms' => $atMs, 'kind' => $kind, 'label' => itkClean($label, 120), 'detail' => itkClean($detail, 300)];
    $hash = itkEventHash($e, $prev);
    $pdo->prepare('INSERT INTO hc_issue_ticket_events (request_id, n, at_ms, kind, label, detail, prev, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        ->execute([$request, $n, $e['at_ms'], $kind, $e['label'], $e['detail'], $prev, $hash]);
    return $hash;
}

function itkNumberFor(string $request): ?string {
    $st = itkPdo()->prepare('SELECT number FROM hc_issue_tickets WHERE request_id = ?');
    $st->execute([$request]);
    $n = $st->fetchColumn();
    return is_string($n) ? $n : null;
}

/**
 * Añade un paso al log de un ticket ya emitido (cambio de estado, constancia vinculada). Nunca reescribe uno anterior.
 * Devuelve false si la solicitud no tiene ticket (las anteriores a esta herramienta).
 */
function itkAppend(string $request, string $kind, string $label, string $detail = ''): bool {
    $pdo = itkPdo();
    $pdo->beginTransaction();
    try {
        // Bloqueo de la fila del ticket (no la modifica): dos pasos a la vez no pueden tomar el mismo número.
        $st = $pdo->prepare('SELECT request_id FROM hc_issue_tickets WHERE request_id = ?' . (itkPg() ? ' FOR UPDATE' : ''));
        $st->execute([$request]);
        if (!$st->fetchColumn()) { $pdo->rollBack(); return false; }
        $head = $pdo->prepare('SELECT n, at_ms, hash FROM hc_issue_ticket_events WHERE request_id = ? ORDER BY n DESC LIMIT 1');
        $head->execute([$request]);
        $h = $head->fetch();
        if (!$h) { $pdo->rollBack(); return false; }
        itkInsertEvent($pdo, $request, (int)$h['n'] + 1, $kind, $label, $detail, max(itkNowMs(), (int)$h['at_ms']), (string)$h['hash']);
        $pdo->commit();
        return true;
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
}

/** Comprueba el sello del ticket y la cadena completa de su log. */
function itkVerify(array $row, array $events): array {
    if (!hash_equals(itkSeal($row), (string)$row['seal'])) return ['intact' => false, 'problem' => 'Los datos del ticket no coinciden con su sello.', 'at' => 0];
    if (!hash_equals(itkNumber((string)$row['seal']), (string)$row['number'])) return ['intact' => false, 'problem' => 'El número del ticket no coincide con su sello.', 'at' => 0];
    if (!$events) return ['intact' => false, 'problem' => 'Falta el log del ticket.', 'at' => 0];
    $prev = (string)$row['seal'];
    foreach (array_values($events) as $i => $e) {
        if ((int)$e['n'] !== $i + 1) return ['intact' => false, 'problem' => 'Falta un paso del log antes del paso ' . (int)$e['n'] . '.', 'at' => (int)$e['n']];
        if (!hash_equals($prev, (string)$e['prev']) || !hash_equals(itkEventHash($e, $prev), (string)$e['hash'])) {
            return ['intact' => false, 'problem' => 'El paso ' . (int)$e['n'] . ' del log fue alterado.', 'at' => (int)$e['n']];
        }
        $prev = (string)$e['hash'];
    }
    return ['intact' => true, 'problem' => null, 'at' => 0];
}

function itkEvents(string $request): array {
    $st = itkPdo()->prepare('SELECT n, at_ms, kind, label, detail, prev, hash FROM hc_issue_ticket_events WHERE request_id = ? ORDER BY n');
    $st->execute([$request]);
    return $st->fetchAll();
}

/** Lo que ve la persona: sin el uid ni los HMAC de cada paso (solo el sello del ticket y el del último paso). */
function itkPublic(array $row, array $events, bool $withLog): array {
    $check = itkVerify($row, $events);
    $status = 'pending';
    foreach ($events as $e) if ($e['kind'] === 'status' && preg_match('/\(([a-z_]+)\)$/', (string)$e['detail'], $m) && isset(ITK_STATUS_LABELS[$m[1]])) $status = $m[1];
    $last = $events ? end($events) : null;
    $out = [
        'number' => $row['number'], 'requestId' => $row['request_id'], 'account' => $row['owner_email'] !== '' ? $row['owner_email'] : 'Cuenta ' . substr((string)$row['owner_uid'], 0, 8),
        'file' => ['name' => $row['file_name'], 'mime' => $row['file_mime'], 'size' => (int)$row['file_size']],
        'createdAt' => (int)$row['created_at'], 'status' => $status, 'statusLabel' => ITK_STATUS_LABELS[$status], 'steps' => count($events),
        'updatedAt' => $last ? (int)$last['at_ms'] : (int)$row['created_at'] * 1000, 'lastStep' => $last ? (string)$last['label'] : '',
        'seal' => $row['seal'], 'head' => $last ? $last['hash'] : '', 'intact' => $check['intact'], 'problem' => $check['problem'], 'brokenAt' => $check['at'],
    ];
    if ($withLog) $out['log'] = array_map(fn($e) => ['n' => (int)$e['n'], 'at' => (int)$e['at_ms'], 'kind' => $e['kind'], 'label' => $e['label'], 'detail' => $e['detail']], $events);
    return $out;
}

/** Un ticket por número; con $ownerUid solo si es de esa cuenta (null = el administrador, todos). */
function itkGet(string $number, ?string $ownerUid): ?array {
    if (!itkValidNumber($number)) return null;
    $sql = 'SELECT * FROM hc_issue_tickets WHERE number = ?' . ($ownerUid !== null ? ' AND owner_uid = ?' : '');
    $st = itkPdo()->prepare($sql);
    $st->execute($ownerUid !== null ? [$number, strtolower($ownerUid)] : [$number]);
    $row = $st->fetch();
    return $row ? itkPublic($row, itkEvents((string)$row['request_id']), true) : null;
}

/** Los tickets más recientes: los de una cuenta o, con null, todos (administrador). */
function itkList(?string $ownerUid, int $limit = 60): array {
    $limit = max(1, min(200, $limit));
    $sql = 'SELECT * FROM hc_issue_tickets' . ($ownerUid !== null ? ' WHERE owner_uid = ?' : '') . ' ORDER BY seq DESC LIMIT ' . $limit;
    $st = itkPdo()->prepare($sql);
    $st->execute($ownerUid !== null ? [strtolower($ownerUid)] : []);
    return array_map(fn($row) => itkPublic($row, itkEvents((string)$row['request_id']), false), $st->fetchAll());
}

/** Paso del log para un cambio de estado hecho por el administrador. */
function itkRecordStatus(string $request, string $status): void {
    if (!isset(ITK_STATUS_LABELS[$status])) return;
    itkAppend($request, 'status', 'Estado: ' . ITK_STATUS_LABELS[$status], 'Actualizado por el administrador (' . $status . ')');
}
