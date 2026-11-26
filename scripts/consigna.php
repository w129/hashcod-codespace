<?php
// OpencriptG › Consigna (FileCodeBox): tareas del contenedor (docker-entrypoint.sh). docs/OPENCRIPTG_CONSIGNA.md
//   php scripts/consigna.php tls      crea el certificado TLS de FileCodeBox si no existe (todo va por HTTPS, también en 127.0.0.1)
//   php scripts/consigna.php pull     antes de arrancar FileCodeBox: restaura su base y sus archivos desde la copia si no hay datos
//   php scripts/consigna.php setup    con FileCodeBox ya en marcha: lo configura la primera vez (subidas cerradas, «para siempre»)
//   php scripts/consigna.php push     periódicamente: copia lo nuevo al almacén compartido
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/../hashcod-consigna-lib.php';

$cmd = $argv[1] ?? '';
$log = fn(string $m) => fwrite(STDERR, '[consigna] ' . $m . "\n");
try {
    if ($cmd === 'tls') { $ok = consignaTlsEnsure(); $log($ok ? 'certificado TLS listo en ' . consignaTlsDir() : 'no se pudo crear el certificado TLS'); exit($ok ? 0 : 1); }
    if ($cmd === 'pull') { $r = consignaBackupPull(); $log('pull: ' . json_encode($r, JSON_UNESCAPED_UNICODE)); exit(0); }
    if ($cmd === 'push') { $r = consignaBackupPush(); if (!empty($r['files']) || !empty($r['db'])) $log('push: ' . json_encode($r, JSON_UNESCAPED_UNICODE)); exit(0); }
    if ($cmd === 'setup') {
        for ($i = 0; $i < 60 && !consignaUp(); $i++) sleep(1);
        if (!consignaUp()) { $log('FileCodeBox no responde en ' . consignaBase()); exit(1); }
        $ok = consignaSetup();
        $log($ok ? 'FileCodeBox configurado (subidas cerradas, «para siempre»)' : 'no se pudo configurar FileCodeBox');
        exit($ok ? 0 : 1);
    }
} catch (Throwable $e) { $log($cmd . ': ' . $e->getMessage()); exit(1); }
fwrite(STDERR, "uso: php scripts/consigna.php tls|pull|setup|push\n");
exit(2);
