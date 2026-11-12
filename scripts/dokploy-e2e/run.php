<?php
declare(strict_types=1);
/**
 * The platform's own Dokploy code (admin-dokploy-lib.php, unchanged) against a REAL Dokploy: the same calls the admin page makes.
 *   php -d curl.cainfo=$DOKPLOY_CA scripts/dokploy-e2e/run.php <report.json>
 * Needs DOKPLOY_URL, DOKPLOY_API_KEY (bootstrap.sh) and HASHCOD_SEAL_DB (a throwaway SQLite file).
 * Each step is timed and recorded; the first failure stops the run with exit code 1.
 */
if (PHP_SAPI !== 'cli') exit(1);
require_once dirname(__DIR__, 2) . '/admin-dokploy-lib.php';
$reportFile = $argv[1] ?? 'dokploy-e2e-report.json';
putenv('DOKPLOY_APPS_DOMAIN=' . (getenv('DOKPLOY_APPS_DOMAIN') ?: 'e2e.hashcod.test'));
$dni = '10000000009';   // a DNI account (valid Luhn check digit), as xu.dni creates them
$accounts = [['id' => '00000000-0000-4000-8000-000000000001', 'email' => "dni-$dni@accounts.hashcod.internal", 'createdAt' => time(), 'pro' => null, 'banned' => false]];
$steps = []; $t0 = microtime(true);
$step = function (string $name, callable $fn) use (&$steps, $reportFile, &$t0): mixed {
    $start = microtime(true);
    try { [$ok, $detail, $value] = $fn() + [2 => null]; } catch (Throwable $e) { [$ok, $detail, $value] = [false, get_class($e) . ': ' . $e->getMessage(), null]; }
    $steps[] = ['step' => $name, 'ok' => $ok, 'seconds' => round(microtime(true) - $start, 1), 'detail' => $detail];
    printf("%s %-55s %6.1fs  %s\n", $ok ? '✔' : '✘', $name, microtime(true) - $start, $detail);
    file_put_contents($reportFile, json_encode(['ok' => $ok && !array_filter($steps, fn($s) => !$s['ok']), 'steps' => $steps, 'seconds' => round(microtime(true) - $t0, 1)], JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    if (!$ok) exit(1);
    return $value;
};
$appOf = function () use ($accounts, $dni): ?array {
    $o = dokployOverview($accounts);
    foreach ($o['accounts'] as $a) if ($a['dni'] === $dni) return $a['apps'][0] ?? null;
    return null;
};
$waitFor = function (array $want, int $seconds) use ($appOf): array {
    $deadline = time() + $seconds; $app = null;
    do { $app = $appOf(); if ($app && in_array($app['status'], $want, true)) return [true, $app]; if ($app && $app['status'] === 'error') return [false, $app]; sleep(5); } while (time() < $deadline);
    return [false, $app];
};

$step('Dokploy conectado por https con la clave', function () use ($accounts) {
    $o = dokployOverview($accounts);
    return [$o['configured'] && $o['online'], 'versión ' . ($o['version'] ?: '?') . ', ' . count($o['accounts']) . ' cuenta DNI'];
});
$step('Proyecto de la cuenta DNI en Dokploy', function () use ($dni) {
    $r = dokployEnsureProject($dni);
    return [!empty($r['ok']), $r['ok'] ? 'proyecto ' . dokployProjectName($dni) . ' (' . $r['project']['project_id'] . ')' : $r['error']];
});
$appId = $step('Nueva plataforma desde imagen de Docker (nginx)', function () use ($dni) {
    $r = dokployAppCreate($dni, 'Tienda Demo', ['type' => 'docker', 'image' => 'nginx:1.27-alpine'], 80);
    return [!empty($r['ok']) && !empty($r['deploying']), $r['ok'] ? "aplicación {$r['applicationId']} en https://{$r['host']}" . ($r['note'] ? " — {$r['note']}" : '') : $r['error'], $r['applicationId'] ?? null];
});
$step('Despliegue terminado (estado «En línea»)', function () use ($waitFor) {
    [$ok, $app] = $waitFor(['done'], 420);
    return [$ok, $app ? "estado: {$app['statusLabel']}" : 'la plataforma no aparece'];
});
$host = $appOf()['host'] ?? '';
$step('La plataforma responde por https a través de Traefik', function () use ($host) {
    // DNS for the test domain does not exist and Let's Encrypt cannot issue on a runner: the request goes to this machine's Traefik
    // with the platform's host name and accepts Traefik's default certificate. In production the certificate is a real one.
    $deadline = time() + 120; $code = 0; $body = '';
    do {
        $ch = curl_init("https://$host/");
        curl_setopt_array($ch, [CURLOPT_RESOLVE => ["$host:443:127.0.0.1"], CURLOPT_RETURNTRANSFER => true, CURLOPT_SSL_VERIFYPEER => false, CURLOPT_SSL_VERIFYHOST => 0, CURLOPT_TIMEOUT => 10, CURLOPT_PROTOCOLS => CURLPROTO_HTTPS]);
        $body = (string)curl_exec($ch); $code = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE); curl_close($ch);
        if ($code === 200 && str_contains($body, 'nginx')) break;
        sleep(5);
    } while (time() < $deadline);
    return [$code === 200 && str_contains($body, 'nginx'), "https://$host → $code" . (str_contains($body, 'Welcome to nginx') ? ' «Welcome to nginx!»' : '')];
});
$step('Detener', function () use ($dni, $appId, $waitFor) {
    $r = dokployAppAction($dni, $appId, 'stop');
    if (!$r['ok']) return [false, $r['error']];
    [$ok, $app] = $waitFor(['idle'], 120);
    return [$ok, 'estado: ' . ($app['statusLabel'] ?? '?')];
});
$step('Iniciar', function () use ($dni, $appId, $waitFor) {
    $r = dokployAppAction($dni, $appId, 'start');
    if (!$r['ok']) return [false, $r['error']];
    [$ok, $app] = $waitFor(['done'], 180);
    return [$ok, 'estado: ' . ($app['statusLabel'] ?? '?')];
});
$step('Volver a desplegar', function () use ($dni, $appId, $waitFor) {
    $r = dokployAppAction($dni, $appId, 'redeploy');
    if (!$r['ok']) return [false, $r['error']];
    sleep(5);
    [$ok, $app] = $waitFor(['done'], 300);
    return [$ok, 'estado: ' . ($app['statusLabel'] ?? '?')];
});
$step('Otra cuenta no puede tocar esta plataforma', function () use ($appId) {
    $r = dokployAppAction('20000000008', $appId, 'stop');
    return [!$r['ok'] && $r['status'] === 404, $r['error'] ?? 'se aceptó (mal)'];
});
$step('Eliminar (se borra de Dokploy)', function () use ($dni, $appId) {
    $r = dokployAppAction($dni, $appId, 'delete');
    if (!$r['ok']) return [false, $r['error']];
    $remote = dokployProjects();
    $still = false; foreach ($remote ?? [] as $p) if (isset($p['apps'][$appId])) $still = true;
    return [$remote !== null && !$still, 'ya no está en Dokploy'];
});
echo "\nTodo funcionó con un Dokploy real.\n";
