<?php
declare(strict_types=1);
/**
 * Emisión del Issue ticket al enviar un archivo a tokenizar (hashcod-tokenization.php, acción submit). Todo lo que entra en el
 * ticket viene del servidor: el id y la hora de la solicitud que devolvió el registro, el nombre, tipo y tamaño del archivo
 * según el registro de archivos (no lo que diga el navegador) y la cuenta de la sesión firmada.
 */
require_once __DIR__ . '/issue-ticket-lib.php';

/** Nombre, tipo y tamaño del archivo según el registro: los trae la respuesta del envío o, si no, la lista de archivos. */
function itkFileMeta(array $request, string $fileId): ?array {
    $f = $request['file'] ?? null;
    if (is_array($f) && is_string($f['name'] ?? null) && is_string($f['mime'] ?? null) && is_numeric($f['size'] ?? null)) {
        return ['name' => $f['name'], 'mime' => $f['mime'], 'size' => (int)$f['size']];
    }
    if (!function_exists('hcsCall')) return null;
    $list = json_decode((string)(hcsCall('files.list', null)['raw'] ?? ''), true);
    foreach ((array)($list['files'] ?? []) as $row) {
        if (is_array($row) && ($row['id'] ?? null) === $fileId) return ['name' => (string)($row['name'] ?? ''), 'mime' => (string)($row['type'] ?? ''), 'size' => (int)($row['size'] ?? 0)];
    }
    return null;
}

function itkHumanSize(int $n): string {
    if ($n < 1024) return $n . ' B';
    if ($n < 1048576) return number_format($n / 1024, 1, ',', '.') . ' KB';
    return number_format($n / 1048576, 1, ',', '.') . ' MB';
}

/**
 * Emite (o devuelve, si ya existe) el ticket de la solicitud. $clock: milisegundos de cada paso medidos en la petición.
 * Devuelve ['number' => ...] o null si no hay datos suficientes.
 */
function itkIssueForSubmission(array $request, string $fileId, array $session, array $clock, bool $marketIndexed): ?array {
    $requestId = (string)($request['id'] ?? '');
    $meta = itkFileMeta($request, $fileId);
    if ($requestId === '' || $meta === null) return null;
    $created = strtotime((string)($request['createdAt'] ?? '')) ?: time();
    $now = itkNowMs();
    $short = substr($requestId, 0, 8);
    $steps = [
        ['received', 'Solicitud recibida', 'Archivo «' . $meta['name'] . '» enviado a tokenizar desde Files', $clock['received'] ?? $now],
        ['identity', 'Cuenta verificada', 'El xu.dni corresponde a la cuenta que inició sesión', $clock['identity'] ?? $now],
        ['file', 'Archivo comprobado en el registro', 'Código de acceso correcto · ' . ($meta['mime'] ?: 'tipo desconocido') . ' · ' . itkHumanSize($meta['size']), $clock['queued'] ?? $now],
        ['queued', 'En cola de tokenización', 'Solicitud ' . $short . ' guardada · Estado: Pendiente', $clock['queued'] ?? $now],
        ['market', $marketIndexed ? 'Índice del Mercado creado' : 'Índice del Mercado pendiente', $marketIndexed ? 'La tokenización nace en el Mercado con índice 100' : 'Se creará cuando el administrador revise la solicitud', $now],
        ['issued', 'Ticket emitido y sellado', 'HMAC-SHA256 encadenado: no se puede editar ni borrar', $now],
    ];
    $ticket = itkIssue([
        'request_id' => $requestId, 'owner_uid' => (string)$session['uid'], 'owner_email' => (string)($session['email'] ?? ''),
        'file_id' => $fileId, 'file_name' => $meta['name'], 'file_mime' => $meta['mime'], 'file_size' => $meta['size'], 'created_at' => $created,
    ], $steps);
    return $ticket ? ['number' => $ticket['number']] : null;
}
