<?php
declare(strict_types=1);
/**
 * Background runner of one administrator answer (admin-search-answer-lib.php). CLI only: `php admin-search-run.php <job id>`,
 * started detached by /api/admin/search-answer so that the seconds the language model takes never hold a web worker.
 * question → retrieval → related words → prompt → generation, and the result is stored for the page to read.
 */
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/admin-search-answer-lib.php';
$id = (string)($argv[1] ?? '');
if (!preg_match('/^asa_[a-f0-9]{24}$/', $id)) exit(2);
adminSearchJobRun($id);
