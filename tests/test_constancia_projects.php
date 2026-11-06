<?php
/** Tokenized projects (mode A): only files the constancia commits to, safe paths and slugs, limits, publish rules. */
$tmp = sys_get_temp_dir() . '/constancia_projects_' . getmypid();
mkdir($tmp, 0700, true);
putenv('HASHCOD_SEAL_DB=' . $tmp . '/db.sqlite');
putenv('HASHCOD_SEAL_DATA_DIR=' . $tmp . '/data');
putenv('HASHCOD_SEAL_DOMAIN=hashcodcodespace.dev');
putenv('HASHCOD_PROJECT_MAX_FILE_BYTES=64');
putenv('HASHCOD_PROJECT_MAX_BYTES=100');
putenv('HASHCOD_PROJECT_MAX_PER_ACCOUNT=2');
require __DIR__ . '/fixtures/constancia-test-db.php';
require_once __DIR__ . '/../constancia-projects.php';
$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }
function throws(callable $fn, string $needle): bool { try { $fn(); return false; } catch (InvalidArgumentException $e) { return str_contains($e->getMessage(), $needle); } }

$pdo = constanciaDb();
$insert = $pdo->prepare('INSERT INTO constancias (number,year,seq,credential_id,holder_type,holder_name,asset_name,asset_type,version,ai_use,visibility,digest,merkle_root,manifest_json,credential_json,fingerprint,tsa_reply,tsa_gen_time,anchors_json,seal_seed,template_version,ledger_hash,cod,status,created_at) VALUES (?,2026,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
$sha = fn(string $s) => hash('sha512', $s);
$add = function (string $number, int $seq, string $digest, ?array $manifest, string $status = 'vigente') use ($insert) {
    $insert->execute([$number, $seq, 'urn:x', 'persona_fisica', 'Ana', 'obra', 'output', '1', 'generated', 'public', $digest, $manifest ? $digest : null, $manifest ? json_encode($manifest) : null,
        '{}', '00', 'x', '2026-11-05T00:00:00Z', '[]', '00', 't', '00', 'x', $status, time()]);
};
$add('HC-2026-000001', 1, $sha('<h1>hola</h1>'), null);
$batch = [['path' => 'index.html', 'sha512' => $sha('<h1>web</h1>')], ['path' => 'js/app.js', 'sha512' => $sha('console.log(1)')], ['path' => 'big.bin', 'sha512' => $sha(str_repeat('x', 70))]];
$add('HC-2026-000002', 2, str_repeat('a', 128), $batch);
$add('HC-2026-000003', 3, $sha('otro'), null);
$row = fn(string $n) => (function () use ($pdo, $n) { $st = $pdo->prepare('SELECT * FROM constancias WHERE number = ?'); $st->execute([$n]); return $st->fetch(PDO::FETCH_ASSOC); })();

// slugs
check(constanciaProjectSlugError('mi-web-1') === null && constanciaProjectSlugError('ab') !== null && constanciaProjectSlugError('-mal') !== null && constanciaProjectSlugError('a--b') !== null, 'slug rules: 3–40, lowercase, inner hyphens');
check(constanciaProjectSlugError('www') === 'Ese nombre está reservado.' && constanciaProjectSlugError('s12') === 'Ese nombre está reservado.' && constanciaProjectSlugError('xn--abc') !== null, 'reserved names, server names and punycode refused');
check(constanciaProjectsDomain() === 'p.hashcodcodespace.dev' && constanciaProjectUrl('mi-web') === 'https://mi-web.p.hashcodcodespace.dev', 'projects live under https://<slug>.p.<domain>');

// create
$single = constanciaProjectCreate($pdo, 'u1', $row('HC-2026-000001'), 'Mi-Web');
check($single['slug'] === 'mi-web' && $single['status'] === 'draft', 'a project is created as a draft, slug lowercased');
check(throws(fn() => constanciaProjectCreate($pdo, 'u2', $row('HC-2026-000003'), 'mi-web'), 'ya está en uso'), 'slugs are unique');
check(throws(fn() => constanciaProjectCreate($pdo, 'u1', $row('HC-2026-000001'), 'otra'), 'ya tiene un proyecto'), 'one project per constancia');
$batchProject = constanciaProjectCreate($pdo, 'u1', $row('HC-2026-000002'), 'serie');
check(throws(fn() => constanciaProjectCreate($pdo, 'u1', $row('HC-2026-000003'), 'tercero'), 'hasta 2 proyectos'), 'per-account limit');

// single-file constancia: any safe path, only the registered bytes, only one path
check(throws(fn() => constanciaProjectAddFile($pdo, $single, $row('HC-2026-000001'), 'index.html', '<h1>adios</h1>'), 'no coincide'), 'other bytes are refused');
$f = constanciaProjectAddFile($pdo, $single, $row('HC-2026-000001'), 'index.html', '<h1>hola</h1>');
check($f['sha512'] === $sha('<h1>hola</h1>') && is_file(constanciaProjectBlobPath($f['sha512'])), 'the registered file is accepted and stored by its SHA-512');
check(throws(fn() => constanciaProjectAddFile($pdo, $single, $row('HC-2026-000001'), 'otra.html', '<h1>hola</h1>'), 'un solo archivo'), 'a single-file constancia keeps one path');

// batch: the path must be in the manifest and the bytes must be that leaf
foreach (['../etc/passwd', '/abs.html', 'a//b.html', "a\\b.html", "x\0.html", './index.html', ''] as $bad) check(throws(fn() => constanciaProjectAddFile($pdo, $batchProject, $row('HC-2026-000002'), $bad, 'x'), 'Ruta'), 'unsafe path refused: ' . json_encode($bad));
check(throws(fn() => constanciaProjectAddFile($pdo, $batchProject, $row('HC-2026-000002'), 'otro.html', '<h1>web</h1>'), 'no incluye'), 'a path outside the manifest is refused');
check(throws(fn() => constanciaProjectAddFile($pdo, $batchProject, $row('HC-2026-000002'), 'js/app.js', '<h1>web</h1>'), 'no coincide'), 'the bytes of another path are refused');
constanciaProjectAddFile($pdo, $batchProject, $row('HC-2026-000002'), 'index.html', '<h1>web</h1>');
constanciaProjectAddFile($pdo, $batchProject, $row('HC-2026-000002'), 'js/app.js', 'console.log(1)');
check(throws(fn() => constanciaProjectAddFile($pdo, $batchProject, $row('HC-2026-000002'), 'big.bin', str_repeat('x', 70)), 'tamaño máximo'), 'a file over the per-file limit is refused');
$out = constanciaProjectOut($pdo, $batchProject, $row('HC-2026-000002'));
check($out['committed'][0] === ['path' => 'index.html', 'sha512' => $sha('<h1>web</h1>')] && count($out['committed']) === 3, 'account view: the registered paths and SHA-512, for checking in the browser before uploading');
check(constanciaProjectOut($pdo, $single, $row('HC-2026-000001'))['committed'] === [['path' => null, 'sha512' => $sha('<h1>hola</h1>')]], 'single-file constancia: one registered digest, no path');
check(count($out['files']) === 2 && $out['missing'] === ['big.bin'] && $out['bytes'] === strlen('<h1>web</h1>') + strlen('console.log(1)'), 'account view: files present and the committed ones still missing');

// publish rules
$empty = ['number' => 'HC-2026-000009'];
check(throws(fn() => constanciaProjectAction($pdo, ['number' => 'HC-2026-000003'], $row('HC-2026-000003'), 'publish'), 'al menos un archivo'), 'publishing needs files');
$pub = constanciaProjectAction($pdo, $batchProject, $row('HC-2026-000002'), 'publish');
check($pub['status'] === 'published' && constanciaProjectBySlug($pdo, 'SERIE')['number'] === 'HC-2026-000002', 'published, found by slug (case-insensitive)');
$pdo->exec("UPDATE constancias SET status = 'revocada' WHERE number = 'HC-2026-000001'");
check(throws(fn() => constanciaProjectAction($pdo, $single, $row('HC-2026-000001'), 'publish'), 'revocada'), 'a revoked constancia cannot be published');
check(constanciaProjectAction($pdo, $pub, $row('HC-2026-000002'), 'unpublish')['status'] === 'draft', 'unpublish returns to draft');
check(constanciaProjectAction($pdo, $pub, $row('HC-2026-000002'), 'delete') === null && constanciaProjectGet($pdo, 'HC-2026-000002') === null && constanciaProjectFiles($pdo, 'HC-2026-000002') === [], 'delete removes the project records');
check(is_file(constanciaProjectBlobPath($sha('<h1>web</h1>'))), 'content-addressed blobs stay (they may be shared)');

exec('rm -rf ' . escapeshellarg($tmp));
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
