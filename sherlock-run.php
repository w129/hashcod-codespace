<?php
declare(strict_types=1);
/**
 * Background runner of one Sherlock search (sherlock-lib.php). CLI only: `php sherlock-run.php <job id>`, started detached by
 * /api/sherlock. Runs the original Sherlock CLI with its bundled site list and records progress in sherlock_jobs as it goes.
 */
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/sherlock-lib.php';
$id = (string)($argv[1] ?? '');
if (!preg_match('/^sh_[a-f0-9]{24}$/', $id)) exit(2);
$pdo = constanciaDb();
$job = sherlockJobGet($pdo, $id);
if (!$job || $job['status'] !== 'running') exit(0);
$bin = sherlockBin();
$py = dirname($bin) . '/python';
// how many sites the bundled list checks (NSFW sites are skipped by default)
$total = (int)trim((string)@shell_exec(escapeshellarg($py) . ' -I -c ' . escapeshellarg('import json,importlib.resources as r; d=json.loads(r.files("sherlock_project").joinpath("resources/data.json").read_text()); print(sum(1 for k,v in d.items() if isinstance(v,dict) and not v.get("isNSFW")))') . ' 2>/dev/null'));
$work = sys_get_temp_dir() . '/sherlock-' . $id;
@mkdir($work, 0700, true);
$proc = proc_open([$bin, $job['username'], '--local', '--print-all', '--no-color', '--timeout', '10'], [['file', '/dev/null', 'r'], ['pipe', 'w'], ['file', '/dev/null', 'w']], $pipes, $work,
    sherlockChildEnv($work));
if (!is_resource($proc)) { sherlockJobUpdate($pdo, $id, ['status' => 'failed', 'error' => 'No se pudo iniciar Sherlock.']); exit(1); }
stream_set_blocking($pipes[1], false);
$found = []; $checked = 0; $buffer = ''; $last = 0; $started = time();
sherlockJobUpdate($pdo, $id, ['total' => $total]);
while (true) {
    $chunk = fread($pipes[1], 8192);
    if ($chunk !== false && $chunk !== '') {
        $buffer .= $chunk;
        while (($nl = strpos($buffer, "\n")) !== false) {
            $parsed = sherlockParseLine(substr($buffer, 0, $nl));
            $buffer = substr($buffer, $nl + 1);
            if ($parsed === 'checked') $checked++;
            elseif (is_array($parsed)) { $checked++; $found[] = $parsed; }
        }
    }
    $status = proc_get_status($proc);
    if (time() - $last >= 1 || !$status['running']) {
        sherlockJobUpdate($pdo, $id, ['checked' => $checked, 'found' => json_encode($found, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)]);
        $last = time();
    }
    if (!$status['running']) break;
    if (time() - $started > SHERLOCK_TIME_LIMIT) { proc_terminate($proc, 9); sherlockJobUpdate($pdo, $id, ['status' => 'done', 'error' => 'La búsqueda se cortó al llegar al límite de tiempo; estos son los resultados hasta entonces.']); exit(0); }
    if ($chunk === '' || $chunk === false) usleep(150000);
}
proc_close($proc);
@array_map('unlink', glob($work . '/*') ?: []); @rmdir($work);
sherlockJobUpdate($pdo, $id, ['status' => 'done', 'checked' => max($checked, 0), 'found' => json_encode($found, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)]);
