<?php
/** Background worker for diagram-design generations: `php scripts/diagram_worker.php <jobId>` (started by diagram-design.php). */
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
$id = $argv[1] ?? '';
if (!preg_match('/^[a-f0-9]{32}$/', $id)) exit(2);
require_once __DIR__ . '/../diagram-design.php';
$in = ddJobFile($id) . '.in';
$payload = is_file($in) ? json_decode(secretsDecrypt((string)file_get_contents($in)), true) : null;
@unlink($in); // the key was on disk only for the moment it took to start
if (!is_array($payload) || !isset($payload['config'], $payload['request'])) { ddJobWrite($id, ['status' => 'error', 'error' => 'No se pudo iniciar la generación.']); exit(1); }
set_time_limit(330);
try {
    ddRunJob($id, $payload['config'], $payload['request']);
} catch (Throwable $e) {
    error_log('diagram worker: ' . $e->getMessage());
    ddJobWrite($id, ['status' => 'error', 'error' => 'No se pudo generar el diagrama.']);
}
