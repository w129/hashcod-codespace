<?php
declare(strict_types=1);
/**
 * Bitácora diaria (docs/JOURNAL.md): lo que hace cada persona en la plataforma, día a día, conectada con el cobro RaaS.
 *
 * - Solo se añade: no hay ninguna función ni ruta para modificar o borrar un registro.
 * - Cada registro lleva el hash del anterior y su propio HMAC-SHA256 (clave HKDF del secreto del servidor): si alguien cambia,
 *   quita o intercala un registro en la base de datos, la cadena deja de cuadrar y la bitácora lo muestra («Cadena alterada»).
 * - Dueño: la cuenta con sesión («u:<uid>», la sigue en cualquier dispositivo) o, sin sesión, el navegador («v:<visitante>»).
 * - Tipos: «visit» (la entrada del día, una vez al día), «raas» (una herramienta abierta, con su precio: el mismo cobro que
 *   platform-raas-lib.php, raasCatalog) y «upload» (un archivo subido a Files).
 * Almacén: PostgreSQL compartido (shared-kv.php), con insertOnce para que un número de registro no se pueda reescribir; sin él,
 * un archivo JSONL por dueño con bloqueo.
 */
require_once __DIR__ . '/shared-kv.php';
require_once __DIR__ . '/mldsa-access.php';
require_once __DIR__ . '/platform-visits-lib.php';

const PJ_NS = 'journal';
const PJ_MAX_READ = 5000;

function pjMacKey(): string { return hash_hkdf('sha256', mldsaAccessSecret(), 32, 'hashcod-journal-v1'); }
// El día en la zona horaria de la persona (platform-visits-lib.php): una entrada a las 20:15 en Lima es de ese día, no del siguiente en UTC.
function pjDay(int $t): string { return hashcodClientDay($t); }
function pjValidOwner(string $owner): bool { return preg_match('/^(?:u:[0-9a-f-]{36}|v:[a-f0-9]{32})$/D', $owner) === 1; }

/** El dueño de esta petición: la cuenta con sesión o, si no hay, el visitante anónimo del navegador. */
function pjOwner(): string {
    if (!function_exists('hashcodAuthSession')) require_once __DIR__ . '/platform-auth-lib.php';
    $session = hashcodAuthSession();
    if ($session !== null && ($session['guestUntil'] ?? 0) === 0) return 'u:' . strtolower((string)$session['uid']);
    return 'v:' . platformVisitorId();
}

/** HMAC del registro: el anterior + los campos en un orden fijo. */
function pjSign(array $entry, string $prev): string {
    $fields = [$entry['seq'], $entry['t'], $entry['kind'], $entry['label'], number_format((float)$entry['usd'], 2, '.', ''), $prev];
    return hash_hmac('sha256', implode("\x1f", array_map('strval', $fields)), pjMacKey());
}
function pjMake(int $seq, string $kind, string $label, float $usd, string $prev): array {
    $entry = ['seq' => $seq, 't' => time(), 'kind' => $kind, 'label' => mb_substr($label, 0, 160), 'usd' => round($usd, 2), 'prev' => $prev];
    $entry['hash'] = pjSign($entry, $prev);
    return $entry;
}
function pjFile(string $owner): string {
    $dir = __DIR__ . '/data_storage/platform-journal';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    return $dir . '/' . hash('sha256', $owner) . '.jsonl';
}

/**
 * Añade un registro. $once (p. ej. «visit|2026-11-27») hace que solo se anote una vez. Devuelve el registro, o null si ya
 * estaba ($once) o el dueño no es válido. Nunca reescribe uno existente.
 */
function pjAppend(string $owner, string $kind, string $label, float $usd = 0.0, ?string $once = null): ?array {
    if (!pjValidOwner($owner) || !in_array($kind, ['visit', 'raas', 'upload'], true)) return null;
    if (sharedKvEnabled()) {
        if ($once !== null && !sharedKvInsertOnce(PJ_NS, 'once:' . $owner . ':' . $once, '1', 40 * 86400)) return null;
        $made = null;
        // La fila «head» hace de candado: dos registros a la vez no pueden tomar el mismo número.
        sharedKvUpdate(PJ_NS, 'head:' . $owner, function (?string $raw) use ($owner, $kind, $label, $usd, &$made) {
            $head = $raw !== null ? json_decode($raw, true) : null;
            $seq = (int)($head['seq'] ?? 0) + 1; $prev = (string)($head['hash'] ?? str_repeat('0', 64));
            $entry = pjMake($seq, $kind, $label, $usd, $prev);
            if (!sharedKvInsertOnce(PJ_NS, 'e:' . $owner . ':' . str_pad((string)$seq, 10, '0', STR_PAD_LEFT), (string)json_encode($entry, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES))) {
                throw new RuntimeException('journal_sequence_taken');
            }
            $made = $entry;
            return ['write', (string)json_encode(['seq' => $seq, 'hash' => $entry['hash']])];
        }, true);
        return $made;
    }
    $h = fopen(pjFile($owner), 'c+');
    if ($h === false) return null;
    try {
        flock($h, LOCK_EX);
        $lines = array_values(array_filter(explode("\n", (string)stream_get_contents($h))));
        $last = $lines ? json_decode(end($lines), true) : null;
        if ($once !== null) foreach ($lines as $line) { $e = json_decode($line, true); if (($e['once'] ?? null) === $once) return null; }
        $entry = pjMake((int)($last['seq'] ?? 0) + 1, $kind, $label, $usd, (string)($last['hash'] ?? str_repeat('0', 64)));
        $stored = $entry + ($once !== null ? ['once' => $once] : []);
        fseek($h, 0, SEEK_END);
        fwrite($h, json_encode($stored, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\n");
        fflush($h);
        return $entry;
    } finally { flock($h, LOCK_UN); fclose($h); }
}

/** Todos los registros del dueño, en orden. */
function pjEntries(string $owner): array {
    if (!pjValidOwner($owner)) return [];
    if (sharedKvEnabled()) {
        // Una sola consulta, en el orden de los números de registro (la clave lleva el número con ceros a la izquierda).
        $rows = sharedKvRun(function (PDO $pdo) use ($owner) {
            $st = $pdo->prepare("SELECT v FROM hc_kv WHERE ns = ? AND k LIKE ? ESCAPE '\\' ORDER BY k LIMIT " . PJ_MAX_READ);
            $st->execute([PJ_NS, str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], 'e:' . $owner . ':') . '%']);
            return $st->fetchAll(PDO::FETCH_COLUMN);
        });
        $out = array_values(array_filter(array_map(fn($v) => json_decode((string)$v, true), $rows), 'is_array'));
        $head = json_decode((string)sharedKvGet(PJ_NS, 'head:' . $owner), true);
        return ['entries' => $out, 'head' => is_array($head) ? $head : null];
    }
    $raw = is_file(pjFile($owner)) ? (string)file_get_contents(pjFile($owner)) : '';
    $out = array_values(array_filter(array_map(fn($line) => json_decode($line, true), array_filter(explode("\n", $raw))), 'is_array'));
    $last = $out ? end($out) : null;
    return ['entries' => $out, 'head' => $last ? ['seq' => $last['seq'], 'hash' => $last['hash']] : null];
}

/** Comprueba la cadena completa: números seguidos, cada «prev» igual al hash anterior, cada HMAC correcto y la cabeza al final. */
function pjVerify(array $entries, ?array $head): bool {
    $prev = str_repeat('0', 64); $seq = 0;
    foreach ($entries as $entry) {
        if ((int)($entry['seq'] ?? -1) !== $seq + 1 || ($entry['prev'] ?? null) !== $prev || !hash_equals(pjSign($entry, $prev), (string)($entry['hash'] ?? ''))) return false;
        $prev = (string)$entry['hash']; $seq++;
    }
    return $head === null ? $seq === 0 : ((int)($head['seq'] ?? -1) === $seq && hash_equals((string)($head['hash'] ?? ''), $prev));
}

/** Resumen para la página: últimos $days días con actividad, total del mes y estado de la cadena. */
function pjSummary(string $owner, int $days = 30): array {
    ['entries' => $entries, 'head' => $head] = pjEntries($owner);
    $byDay = [];
    foreach ($entries as $entry) {
        $day = pjDay((int)$entry['t']);
        $byDay[$day] ??= ['day' => $day, 'entries' => [], 'usd' => 0.0, 'actions' => 0];
        $byDay[$day]['entries'][] = ['t' => (int)$entry['t'], 'kind' => (string)$entry['kind'], 'label' => (string)$entry['label'], 'usd' => (float)$entry['usd']];
        $byDay[$day]['usd'] = round($byDay[$day]['usd'] + (float)$entry['usd'], 2);
        $byDay[$day]['actions']++;
    }
    krsort($byDay);
    $month = gmdate('Y-m');
    $monthUsd = round(array_sum(array_map(fn($e) => (float)$e['usd'], array_filter($entries, fn($e) => str_starts_with(pjDay((int)$e['t']), $month)))), 2);
    return ['owner' => str_starts_with($owner, 'u:') ? 'account' : 'browser', 'verified' => pjVerify($entries, $head), 'count' => count($entries),
        'head' => $head ? substr((string)$head['hash'], 0, 12) : null, 'today' => pjDay(time()), 'timeZone' => hashcodClientTimeZone()->getName(), 'month' => $month, 'monthUsd' => $monthUsd,
        'days' => array_slice(array_values($byDay), 0, $days)];
}
