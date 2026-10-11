<?php
/** CLI for the cron tasks of backend-runtime.php:  php scripts/cron.php <task>   (no secret needed: it runs on the host itself). */
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/../backend-runtime.php';
$tasks = hashcodCronTasks();
$name = $argv[1] ?? '';
if (!isset($tasks[$name])) { fwrite(STDERR, "Usage: php scripts/cron.php <" . implode('|', array_keys($tasks)) . ">\n"); exit(2); }
echo json_encode(['task' => $name, 'result' => $tasks[$name]()], JSON_UNESCAPED_SLASHES), "\n";
