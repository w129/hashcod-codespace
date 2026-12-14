<?php
// /ninjatrader8 stays a blank white page until the first feature exists (docs/NINJATRADER8.md).
$root = dirname(__DIR__, 2);
$n = 0;
function check($ok, string $name): void {
    global $n;
    if (!$ok) {
        throw new RuntimeException('FAIL: ' . $name);
    }
    $n++;
}

require_once $root . '/ninjatrader8-blank.php';
$html = ninjatrader8BlankHtml();
check(str_contains($html, 'background:#fff') && str_contains($html, 'color-scheme:light'), 'fondo blanco fijo');
check(str_contains($html, '<title>NinjaTrader 8</title>'), 'título de la pestaña');
check(preg_match('/<body[^>]*><\/body>/', $html) === 1, 'cuerpo vacío');
check(stripos($html, '<script') === false && stripos($html, 'javascript:') === false, 'sin scripts');

$router = file_get_contents($root . '/router.php');
$routeAt = strpos($router, "\$uri === '/ninjatrader8'");
$shareAt = strpos($router, "preg_match('~^/([a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?)/?\$~'");
check($routeAt !== false && $shareAt !== false && $routeAt < $shareAt, 'la ruta gana al slug público de Hatch');

$port = random_int(20000, 40000);
$proc = proc_open(
    ['php', '-S', "127.0.0.1:$port", $root . '/router.php'],
    [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']],
    $pipes
);
for ($i = 0; $i < 50; $i++) {
    if (@fsockopen('127.0.0.1', $port)) {
        break;
    }
    usleep(100000);
}

$get = static function (string $path, string $method = 'GET') use ($port): array {
    $headerFile = tempnam(sys_get_temp_dir(), 'nt8h');
    $bodyFile = tempnam(sys_get_temp_dir(), 'nt8b');
    $proc = proc_open(
        ['curl', '-sS', '-D', $headerFile, '-o', $bodyFile, '-X', $method, '--max-time', '15', '-w', '%{http_code}', "http://127.0.0.1:$port$path"],
        [1 => ['pipe', 'w'], 2 => ['pipe', 'w']],
        $pipes
    );
    $statusText = stream_get_contents($pipes[1]);
    $err = stream_get_contents($pipes[2]);
    fclose($pipes[1]);
    fclose($pipes[2]);
    proc_close($proc);
    $headers = (string)file_get_contents($headerFile);
    $body = (string)file_get_contents($bodyFile);
    unlink($headerFile);
    unlink($bodyFile);
    $status = (int)$statusText;
    if ($status === 0) {
        throw new RuntimeException('curl failed: ' . $err);
    }
    return [$status, $headers, $body];
};

foreach (['/ninjatrader8', '/ninjatrader8/'] as $path) {
    [$status, $headers, $body] = $get($path);
    check($status === 200, "$path responde 200");
    check(stripos($headers, 'text/html') !== false, "$path es HTML");
    check(stripos($headers, 'noindex') !== false, "$path no se indexa");
    check(stripos($headers, 'no-store') !== false, "$path no se cachea");
    check(str_contains($body, 'background:#fff') && preg_match('/<body[^>]*><\/body>/', $body) === 1, "$path está en blanco");
    check(stripos($body, '<script') === false, "$path sin scripts");
}

[$headStatus, $headHeaders, $headBody] = $get('/ninjatrader8', 'HEAD');
check($headStatus === 200 && $headBody === '', 'HEAD sin cuerpo');
check(stripos($headHeaders, 'text/html') !== false, 'HEAD sigue siendo HTML');

[$postStatus, $postHeaders] = $get('/ninjatrader8', 'POST');
check($postStatus === 405 && stripos($postHeaders, 'Allow: GET, HEAD') !== false, 'POST no está permitido');

[$missingStatus, , $missingBody] = $get('/ninjatrader8/extra');
check($missingStatus === 404 && strpos($missingBody, 'background:#fff;color-scheme:light') === false, 'una subruta no es la página en blanco');

if (is_resource($proc)) {
    proc_terminate($proc);
    proc_close($proc);
}

echo "OK ninjatrader8 blank: $n checks\n";
