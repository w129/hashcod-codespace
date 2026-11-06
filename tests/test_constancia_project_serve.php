<?php
/** Serving tokenized projects from <slug>.p.<domain> (step 3): only published + vigente, isolation headers, files by SHA-512. */
$tmp = sys_get_temp_dir() . '/constancia_project_serve_' . getmypid();
mkdir($tmp, 0700, true);
putenv('HASHCOD_SEAL_DB=' . $tmp . '/db.sqlite');
putenv('HASHCOD_SEAL_DATA_DIR=' . $tmp . '/data');
putenv('HASHCOD_SEAL_DOMAIN=hashcodcodespace.dev');
require __DIR__ . '/fixtures/constancia-test-db.php';
require_once __DIR__ . '/../constancia-projects.php';
require_once __DIR__ . '/../constancia-project-serve.php';
$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }

$pdo = constanciaDb();
$insert = $pdo->prepare('INSERT INTO constancias (number,year,seq,credential_id,holder_type,holder_name,asset_name,asset_type,version,ai_use,visibility,digest,merkle_root,manifest_json,credential_json,fingerprint,tsa_reply,tsa_gen_time,anchors_json,seal_seed,template_version,ledger_hash,cod,status,created_at) VALUES (?,2026,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
$sha = fn(string $s) => hash('sha512', $s);
$add = function (string $number, int $seq, string $digest, ?array $manifest) use ($insert) {
    $insert->execute([$number, $seq, 'urn:x', 'persona_fisica', 'Ana', 'obra', 'output', '1', 'generated', 'public', $digest, $manifest ? $digest : null, $manifest ? json_encode($manifest) : null,
        '{}', '00', 'x', '2026-11-05T00:00:00Z', '[]', '00', 't', '00', 'x', 'vigente', time()]);
};
$row = function (string $n) use ($pdo) { $st = $pdo->prepare('SELECT * FROM constancias WHERE number = ?'); $st->execute([$n]); return $st->fetch(PDO::FETCH_ASSOC); };
$files = ['index.html' => '<!doctype html><title>web</title><script type="module" src="/js/app.js"></script>', 'js/app.js' => 'console.log("hola")', 'docs/index.html' => '<h1>docs</h1>', 'img/logo.svg' => '<svg viewBox="0 0 1 1"/>'];
$add('HC-2026-000001', 1, str_repeat('a', 128), array_map(fn($p) => ['path' => $p, 'sha512' => $sha($files[$p])], array_keys($files)));
$add('HC-2026-000002', 2, $sha('solo un archivo'), null);
$add('HC-2026-000003', 3, $sha('borrador'), null);
$web = constanciaProjectCreate($pdo, 'u1', $row('HC-2026-000001'), 'mi-web');
foreach ($files as $p => $bytes) constanciaProjectAddFile($pdo, $web, $row('HC-2026-000001'), $p, $bytes);
constanciaProjectAction($pdo, $web, $row('HC-2026-000001'), 'publish');
$single = constanciaProjectCreate($pdo, 'u1', $row('HC-2026-000002'), 'notas');
constanciaProjectAddFile($pdo, $single, $row('HC-2026-000002'), 'notas.txt', 'solo un archivo');
constanciaProjectAction($pdo, $single, $row('HC-2026-000002'), 'publish');
$draft = constanciaProjectCreate($pdo, 'u2', $row('HC-2026-000003'), 'borrador');
constanciaProjectAddFile($pdo, $draft, $row('HC-2026-000003'), 'b.txt', 'borrador');
$get = fn(string $slug, string $path, string $method = 'GET', string $inm = '', string $range = '') => constanciaProjectResolve($pdo, $slug, $method, $path, $inm, $range);
$body = fn(array $r) => $r['body'] ?? file_get_contents($r['file'], false, null, $r['offset'], $r['length']);

// hosts
check(constanciaProjectHostSlug('mi-web.p.hashcodcodespace.dev') === 'mi-web' && constanciaProjectHostSlug('MI-WEB.p.hashcodcodespace.dev:443') === 'mi-web', 'a project host gives its slug (case and port ignored)');
check(constanciaProjectHostSlug('p.hashcodcodespace.dev') === '', 'the bare projects domain is a project origin with no project');
foreach (['hashcodcodespace.dev', 'www.hashcodcodespace.dev', 's1.hashcodcodespace.dev', 'a.b.p.hashcodcodespace.dev', 'mi-web.p.hashcodcodespace.dev.evil.com', 'mi-webp.hashcodcodespace.dev', 'x_y.p.hashcodcodespace.dev'] as $h)
    check(constanciaProjectHostSlug($h) === null, 'not a project host: ' . $h);

// the published project
$r = $get('mi-web', '/');
$h = $r['headers'];
check($r['status'] === 200 && $body($r) === $files['index.html'] && $h['Content-Type'] === 'text/html; charset=utf-8', '/ serves index.html, byte for byte, as HTML');
check(str_starts_with($h['Content-Security-Policy'], 'sandbox allow-scripts') && !str_contains($h['Content-Security-Policy'], 'allow-same-origin') && str_contains($h['Content-Security-Policy'], "frame-ancestors 'self' https://hashcodcodespace.dev"), 'CSP sandbox without allow-same-origin (opaque origin), framed only by the platform');
check($h['X-Content-Type-Options'] === 'nosniff' && $h['Referrer-Policy'] === 'no-referrer' && $h['Access-Control-Allow-Origin'] === '*' && isset($h['Strict-Transport-Security']), 'nosniff, no-referrer, HSTS, CORS for the opaque origin');
check($h['Hashcod-Constancia'] === 'HC-2026-000001' && $h['Link'] === '<https://hashcodcodespace.dev/verify/HC-2026-000001>; rel="describedby"', 'Hashcod-Constancia header and a Link to the https verification page');
check($h['ETag'] === '"' . substr($sha($files['index.html']), 0, 64) . '"' && $h['Repr-Digest'] === 'sha-512=:' . base64_encode(hash('sha512', $files['index.html'], true)) . ':', 'ETag and Repr-Digest come from the registered SHA-512');
check(!array_filter(array_keys($h), fn($k) => strcasecmp($k, 'Set-Cookie') === 0), 'never a Set-Cookie');
$r = $get('mi-web', '/js/app.js');
check($r['status'] === 200 && $r['headers']['Content-Type'] === 'text/javascript; charset=utf-8' && $body($r) === $files['js/app.js'], 'scripts are served as JavaScript');
check($get('mi-web', '/img/logo.svg')['headers']['Content-Type'] === 'image/svg+xml', 'content type by extension');
check($get('mi-web', '/docs/')['status'] === 200 && $body($get('mi-web', '/docs/')) === '<h1>docs</h1>', 'a folder serves its index.html');
$r = $get('mi-web', '/docs');
check($r['status'] === 308 && $r['headers']['Location'] === '/docs/', 'a folder without the slash redirects to it');
check($get('mi-web', '/js/app.js', 'GET', $get('mi-web', '/js/app.js')['headers']['ETag'])['status'] === 304, 'If-None-Match gives 304');
$r = $get('mi-web', '/js/app.js', 'GET', '', 'bytes=0-6');
check($r['status'] === 206 && $body($r) === 'console' && $r['headers']['Content-Range'] === 'bytes 0-6/' . strlen($files['js/app.js']), 'byte ranges (media seeking)');
check($get('mi-web', '/js/app.js', 'GET', '', 'bytes=999-')['status'] === 416, 'an unsatisfiable range gives 416');
check($get('mi-web', '/js/app.js', 'HEAD')['status'] === 200, 'HEAD is allowed');
check($get('mi-web', '/', 'POST')['status'] === 405 && $get('mi-web', '/', 'OPTIONS')['status'] === 204, 'only GET, HEAD and OPTIONS');
foreach (['/api/constancia/mine', '/api', '/no-existe.html', '/../constancias.sqlite', '/%2e%2e/data/keys.json', '/js/../index.html', '/js//app.js', "/js/app.js%00.html"] as $p) {
    $r = $get('mi-web', $p);
    check($r['status'] === 404 && str_contains($r['body'], 'No encontrado') && $r['headers']['Hashcod-Constancia'] === 'HC-2026-000001', 'own 404 for ' . $p);
}

// a project without index.html lists its files; drafts and unknown names are not served
$r = $get('notas', '/');
check($r['status'] === 200 && str_contains($r['body'], 'href="/notas.txt"') && str_contains($r['body'], 'https://hashcodcodespace.dev/verify/HC-2026-000002'), 'no index.html: a list of the files with the verification link');
check(str_contains($r['headers']['Content-Security-Policy'], "default-src 'none'") && !str_contains($r['body'], '<script'), 'the platform pages on this origin run no script');
check($get('notas', '/notas.txt')['headers']['Content-Type'] === 'text/plain; charset=utf-8', 'text files are text');
check($get('borrador', '/b.txt')['status'] === 404 && $get('nadie', '/')['status'] === 404 && $get('', '/')['status'] === 404 && $get('www', '/')['status'] === 404, 'drafts, unknown and reserved names are 404');

// the verification page's view: only a published project of a vigente constancia, only its address
check(constanciaProjectPublic($pdo, 'HC-2026-000001', 'vigente') === ['url' => 'https://mi-web.p.hashcodcodespace.dev', 'slug' => 'mi-web'], 'verification: a published project shows its https address');
check(constanciaProjectPublic($pdo, 'HC-2026-000003', 'vigente') === null && constanciaProjectPublic($pdo, 'HC-2026-000009', 'vigente') === null, 'verification: drafts and constancias without a project show nothing');
check(constanciaProjectPublic($pdo, 'HC-2026-000001', 'revocada') === null, 'verification: a revoked constancia shows no project');

// revoked constancia, missing blob
$pdo->exec("UPDATE constancias SET status = 'revocada' WHERE number = 'HC-2026-000002'");
$r = $get('notas', '/notas.txt');
check($r['status'] === 410 && str_contains($r['body'], 'revocada') && $r['headers']['Hashcod-Constancia'] === 'HC-2026-000002', 'a revoked constancia: 410 with its own page');
unlink(constanciaProjectBlobPath($sha($files['img/logo.svg'])));
if (constanciaProjectDbStore()) $pdo->prepare('DELETE FROM project_blobs WHERE sha512 = ?')->execute([$sha($files['img/logo.svg'])]);   // gone from the shared store too
check($get('mi-web', '/img/logo.svg')['status'] === 503, 'a registered file missing from storage: 503, never other bytes');

// per-IP budget on project origins, and the visitor IP trusted only from the local proxy
putenv('HASHCOD_PROJECT_RATE_PER_MIN=3');
$counts = []; $inc = function (string $key, int $ttl) use (&$counts) { return $counts[$key] = ($counts[$key] ?? 0) + 1; };
$t = 1_800_000_000;
$allowed = array_map(fn() => constanciaProjectRateAllowed('203.0.113.7', $inc, $t), range(1, 4));
check($allowed === [true, true, true, false], 'a fourth request in the same minute is refused (limit 3)');
check(constanciaProjectRateAllowed('203.0.113.8', $inc, $t) && constanciaProjectRateAllowed('203.0.113.7', $inc, $t + 60), 'other visitors and the next minute are not affected');
putenv('HASHCOD_PROJECT_RATE_PER_MIN');
$_SERVER['REMOTE_ADDR'] = '127.0.0.1'; $_SERVER['HTTP_X_L8_RAILWAY_REAL_IP'] = '198.51.100.4';
check(constanciaProjectClientIp() === '198.51.100.4', 'behind the local proxy, the forwarded visitor IP');
$_SERVER['REMOTE_ADDR'] = '192.0.2.9';
check(constanciaProjectClientIp() === '192.0.2.9', 'a forwarded IP from anyone else is ignored');
$_SERVER['REMOTE_ADDR'] = '127.0.0.1'; $_SERVER['HTTP_X_L8_RAILWAY_REAL_IP'] = 'not-an-ip';
check(constanciaProjectClientIp() === '127.0.0.1', 'a malformed forwarded IP is ignored');
unset($_SERVER['HTTP_X_L8_RAILWAY_REAL_IP']);

// the router hook: an ordinary host goes on to the platform
$_SERVER['HTTP_HOST'] = 'hashcodcodespace.dev';
constanciaProjectHostServe();
check(true, 'the platform host passes through the hook');

exec('rm -rf ' . escapeshellarg($tmp));
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
