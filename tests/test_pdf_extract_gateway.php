<?php
/**
 * /api/pdf-extract answered by the Rust gateway (rust-gateway/src/routes/pdf_extract.rs) must give exactly what pdf-extract.php
 * gives: the same status, headers that matter and body, for valid and broken uploads, refusals and the status route. The same
 * requests go to PHP directly and through the gateway (in front of the same PHP); a fake `java` stands in for OpenDataLoader.
 *   HASHCOD_GATEWAY_BIN=rust-gateway/target/release/hashcod-gateway php -d apc.enable_cli=1 tests/test_pdf_extract_gateway.php
 */
$gatewayBin = getenv('HASHCOD_GATEWAY_BIN') ?: __DIR__ . '/../rust-gateway/target/release/hashcod-gateway';
if (!is_executable($gatewayBin)) { fwrite(STDERR, "gateway binary not found (HASHCOD_GATEWAY_BIN)\n"); exit(2); }
if (!function_exists('apcu_add') || !ini_get('apc.enable_cli')) {
    // the production image has APCu with apc.enable_cli=1 (Dockerfile): re-run with it, as the throttle depends on it
    if (getenv('PDFX_TEST_REEXEC')) { fwrite(STDERR, "APCu is required (php8.3-apcu)\n"); exit(2); }
    putenv('PDFX_TEST_REEXEC=1');
    passthru(escapeshellarg(PHP_BINARY) . ' -d apc.enable_cli=1 ' . implode(' ', array_map('escapeshellarg', $_SERVER['argv'])), $rc);
    exit($rc);
}
$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }

$tmp = sys_get_temp_dir() . '/pdfx_gw_' . getmypid();
mkdir($tmp, 0700, true);
file_put_contents("$tmp/fake.jar", 'jar');
$fixtures = __DIR__ . '/fixtures/pdf-extract';
$env = ['JAVA_BIN' => "$fixtures/fake-java.sh", 'OPENDATALOADER_JAR' => "$tmp/fake.jar", 'PATH' => getenv('PATH'), 'HOME' => $tmp, 'TMPDIR' => $tmp,
    'L8_TRUST_PROXY' => '1', 'APP_ENV' => 'test', 'PDFX_REQUEST_LOG' => "$tmp/requests.log"];

function freePort(): int { $s = stream_socket_server('tcp://127.0.0.1:0'); $p = (int)substr(strrchr(stream_socket_get_name($s, false), ':'), 1); fclose($s); return $p; }
function waitPort(int $port): void { for ($i = 0; $i < 100; $i++) { $c = @fsockopen('127.0.0.1', $port, $e, $s, 0.1); if ($c) { fclose($c); return; } usleep(50000); } fwrite(STDERR, "port $port never opened\n"); exit(2); }

$phpPort = freePort();
$php = proc_open([PHP_BINARY, '-d', 'apc.enable_cli=1', '-d', 'upload_max_filesize=100M', '-d', 'post_max_size=100M', '-S', "127.0.0.1:$phpPort", "$fixtures/router.php"],
    [1 => ['file', '/dev/null', 'w'], 2 => ['file', "$tmp/php.log", 'w']], $pipes, __DIR__ . '/..', $env);
waitPort($phpPort);
$gwPort = freePort();
$gw = proc_open([$gatewayBin], [1 => ['file', '/dev/null', 'w'], 2 => ['file', "$tmp/gw.log", 'w']], $pipes, __DIR__ . '/..',
    $env + ['HASHCOD_GATEWAY_LISTEN' => "127.0.0.1:$gwPort", 'HASHCOD_GATEWAY_UPSTREAM' => "127.0.0.1:$phpPort"]);
waitPort($gwPort);

/** One request; returns [status, content-type, body, x-test-security]. */
function send(int $port, string $method, string $path, array $headers = [], ?string $body = null): array {
    $ch = curl_init("http://127.0.0.1:$port$path");
    curl_setopt_array($ch, [CURLOPT_CUSTOMREQUEST => $method, CURLOPT_RETURNTRANSFER => true, CURLOPT_HEADER => true, CURLOPT_TIMEOUT => 30,
        CURLOPT_HTTPHEADER => array_merge($headers, ['Expect:']), CURLOPT_PROXY => '']);
    if ($body !== null) curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
    $raw = (string)curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE); $hsize = (int)curl_getinfo($ch, CURLINFO_HEADER_SIZE);
    curl_close($ch);
    $head = strtolower(substr($raw, 0, $hsize));
    $h = fn($n) => preg_match('/^' . $n . ':\s*(.*?)\r?$/m', $head, $m) ? trim($m[1]) : null;
    return [$status, $h('content-type'), substr($raw, $hsize), $h('x-test-security'), $h('cache-control')];
}

function multipart(array $parts, string $boundary = 'hcodBoundary7MA4YWxk'): array {
    $body = '';
    foreach ($parts as $p) {
        $body .= "--$boundary\r\nContent-Disposition: form-data; name=\"{$p['name']}\"" . (isset($p['filename']) ? "; filename=\"{$p['filename']}\"" : '') . "\r\n";
        if (isset($p['filename'])) $body .= "Content-Type: application/pdf\r\n";
        $body .= "\r\n{$p['data']}\r\n";
    }
    return ["$body--$boundary--\r\n", "Content-Type: multipart/form-data; boundary=$boundary"];
}

$ipN = 0;
/** The same upload to PHP and to the gateway, each from its own client address (the 3 s throttle is per address). */
function compare(string $name, array $parts, array $extraHeaders = [], ?callable $more = null): void {
    global $phpPort, $gwPort, $ipN;
    [$body, $ct] = multipart($parts);
    $ipN++;
    $a = send($phpPort, 'POST', '/api/pdf-extract', array_merge([$ct, "X-Forwarded-For: 198.51.100.$ipN"], $extraHeaders), $body);
    $b = send($gwPort, 'POST', '/api/pdf-extract', array_merge([$ct, "X-Forwarded-For: 203.0.113.$ipN"], $extraHeaders), $body);
    $same = $a === $b;
    check($same, "$name: same answer through the gateway (HTTP {$a[0]})");
    if (!$same) echo "    php: " . json_encode([$a[0], $a[1], substr($a[2], 0, 300), $a[3], $a[4]]) . "\n    gw:  " . json_encode([$b[0], $b[1], substr($b[2], 0, 300), $b[3], $b[4]]) . "\n";
    if ($more) $more($a, $b);
}

$pdf = fn(string $kind) => ['name' => 'file', 'filename' => 'doc.pdf', 'data' => "%PDF-$kind\n" . str_repeat("x\x00\xff", 100)];
compare('all formats', [$pdf('ok')], [], function ($a) { $j = json_decode($a[2], true); check(($j['ok'] ?? false) && $j['pages'] === 3 && count($j['files']) === 5 && $j['files']['pdf']['binary'] === true, 'all formats: five files, three pages, the annotated PDF in base64'); });
compare('some formats, sanitize, pages', [$pdf('ok'), ['name' => 'formats', 'data' => 'TEXT, markdown ,bogus'], ['name' => 'sanitize', 'data' => '1'], ['name' => 'pages', 'data' => ' 1,3,5-7 ']],
    [], function ($a) { $j = json_decode($a[2], true); check(array_keys($j['files'] ?? []) === ['markdown', 'text'] && str_contains($j['files']['text']['content'], '--sanitize --pages 1,3,5-7 IN'), 'the Java engine got the same arguments (' . trim($j['files']['text']['content'] ?? '') . ')'); });
compare('only json, no page count', [$pdf('nopages'), ['name' => 'formats', 'data' => 'json']]);
compare('text cut at 3 MiB inside a character', [$pdf('big'), ['name' => 'formats', 'data' => 'text']], [], function ($a) { $j = json_decode($a[2], true); check(($j['files']['text']['truncated'] ?? null) === true, 'the long text is marked as cut'); });
compare('invalid UTF-8 in the output', [$pdf('badutf'), ['name' => 'formats', 'data' => 'text,html']]);
compare('engine fails', [$pdf('fail')]);
compare('engine writes nothing', [$pdf('empty')]);
compare('no file', [['name' => 'formats', 'data' => 'json']]);
compare('file field without a name', [['name' => 'file', 'filename' => '', 'data' => '%PDF-ok']]);
compare('not a PDF', [['name' => 'file', 'filename' => 'x.pdf', 'data' => 'hello']]);
compare('empty file', [['name' => 'file', 'filename' => 'x.pdf', 'data' => '']]);
compare('bad pages', [$pdf('ok'), ['name' => 'pages', 'data' => '1-2-3']]);
compare('too many page ranges', [$pdf('ok'), ['name' => 'pages', 'data' => implode(',', range(1, 21))]]);
compare('refused by the platform checks', [$pdf('ok')], ['X-Test-Refuse: 1']);
compare('unrecognised gate answer: handed to PHP', [$pdf('ok')], ['X-Test-Odd-Gate: 1']);
compare('array field: handed to PHP', [$pdf('ok'), ['name' => 'formats[]', 'data' => 'json']]);

// the throttle: a second extraction from the same address within 3 s
[$body, $ct] = multipart([$pdf('ok'), ['name' => 'formats', 'data' => 'json']]);
$phpFirst = send($phpPort, 'POST', '/api/pdf-extract', [$ct, 'X-Forwarded-For: 192.0.2.10'], $body);
$phpSecond = send($phpPort, 'POST', '/api/pdf-extract', [$ct, 'X-Forwarded-For: 192.0.2.10'], $body);
$gwFirst = send($gwPort, 'POST', '/api/pdf-extract', [$ct, 'X-Forwarded-For: 192.0.2.11'], $body);
$gwSecond = send($gwPort, 'POST', '/api/pdf-extract', [$ct, 'X-Forwarded-For: 192.0.2.11'], $body);
check($phpFirst === $gwFirst && $phpSecond === $gwSecond && $gwSecond[0] === 429, 'a second PDF within 3 s from the same address is refused the same way (429)');

// status route
$a = send($phpPort, 'GET', '/api/pdf-extract/status'); $b = send($gwPort, 'GET', '/api/pdf-extract/status');
check($a === $b && json_decode($b[2], true) === ['ok' => true, 'available' => true], 'status: same answer, extractor available');
$a = send($phpPort, 'GET', '/api/pdf-extract/status', ['X-Test-Refuse: 1']); $b = send($gwPort, 'GET', '/api/pdf-extract/status', ['X-Test-Refuse: 1']);
check($a === $b && $b[0] === 403, 'status: refusals pass through unchanged');
$a = send($phpPort, 'DELETE', '/api/pdf-extract'); $b = send($gwPort, 'DELETE', '/api/pdf-extract');
check($a === $b && $b[0] === 404, 'other methods: PHP answers, as before');

// the work really left PHP: of the gateway's uploads, PHP saw only the gate requests (plus the two it was handed back)
$log = (string)@file_get_contents("$tmp/requests.log");
$gates = preg_match_all('#POST /api/pdf-extract/gate$#m', $log); $uploads = preg_match_all('#POST /api/pdf-extract$#m', $log);
check($uploads === 20 && $gates === 18, "PHP ran 20 uploads (18 sent to it directly, 2 handed back) and 18 gate checks for the gateway's ($uploads, $gates)");
check(!preg_match('/pdf-extract|fake-java/i', (string)@file_get_contents("$tmp/gw.log")), 'the gateway logged no errors');

proc_terminate($gw); proc_close($gw); proc_terminate($php); proc_close($php);
if (!getenv("PDFX_KEEP")) exec("rm -rf " . escapeshellarg($tmp));
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
