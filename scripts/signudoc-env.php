<?php
// Imprime, para el arranque (docker-entrypoint.sh), las variables con que corre SignuDoc, como líneas «export NOMBRE='valor'».
// Antes crea su base de datos si falta. Los avisos van a stderr. Sin PostgreSQL no imprime nada (SignuDoc no arranca).
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/../signudoc-lib.php';
$why = signudocEnsureDatabase();
if ($why !== '') { fwrite(STDERR, "[signudoc] $why\n"); exit(1); }
[$env, $warn] = signudocEnv();
foreach ($warn as $w) fwrite(STDERR, "[signudoc] aviso: $w\n");
if ($env === []) exit(1);
foreach ($env as $k => $v) echo 'export ', $k, '=', escapeshellarg($v), "\n";
