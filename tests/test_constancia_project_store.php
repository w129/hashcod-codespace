<?php
/**
 * Project files in a shared store (Cloudflare R2 / S3-compatible, HTTPS only) so that every replica serves every file:
 * SigV4 against the AWS reference vector, upload writes to the store, a replica without the file fetches it and checks its
 * SHA-512 before serving (tampered or missing objects: 503, never other bytes).
 */
require __DIR__ . '/fixtures/https-test.php'; hcodTestTls();   // HTTPS only, also in tests
$tmp = sys_get_temp_dir() . '/constancia_project_store_' . getmypid();
mkdir("$tmp/s3", 0700, true);
putenv('HASHCOD_SEAL_DB=' . $tmp . '/db.sqlite');
putenv('HASHCOD_SEAL_DATA_DIR=' . $tmp . '/data');
putenv('HASHCOD_SEAL_DOMAIN=hashcodcodespace.dev');
require __DIR__ . '/fixtures/constancia-test-db.php';
require_once __DIR__ . '/../constancia-projects.php';
require_once __DIR__ . '/../constancia-project-serve.php';
$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }

// SigV4: the AWS documentation's reference request (IAM ListUsers, 2015-08-30)
$auth = constanciaS3Authorization('GET', '/', 'Action=ListUsers&Version=2010-05-08',
    ['content-type' => 'application/x-www-form-urlencoded; charset=utf-8', 'host' => 'iam.amazonaws.com', 'x-amz-date' => '20150830T123600Z'],
    hash('sha256', ''), 'AKIDEXAMPLE', 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', 'us-east-1', 'iam', '20150830T123600Z');
check($auth === 'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/iam/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7', 'SigV4 matches the AWS reference signature');

// configuration: https only, complete or nothing
check(constanciaProjectStore() === null, 'no store configured: local disk only');
putenv('HASHCOD_PROJECT_S3_ENDPOINT=http://127.0.0.1:9'); putenv('HASHCOD_PROJECT_S3_BUCKET=test-bucket'); putenv('HASHCOD_PROJECT_S3_KEY_ID=testkey'); putenv('HASHCOD_PROJECT_S3_SECRET=testsecret');
check(constanciaProjectStore() === null, 'an http:// endpoint is refused (HTTPS only)');

// readiness: required under Railway (several replicas) or when forced; a configured store makes it ready
putenv('HASHCOD_PROJECT_S3_ENDPOINT'); putenv('RAILWAY_ENVIRONMENT_ID');
check(constanciaProjectsReady(), 'outside Railway and not forced: ready with local disk');
putenv('RAILWAY_ENVIRONMENT_ID=env-test');
check(!constanciaProjectsReady(), 'under Railway without a shared store: not ready (no half-working uploads)');
putenv('HASHCOD_PROJECT_REQUIRE_STORE=0');
check(constanciaProjectsReady(), 'HASHCOD_PROJECT_REQUIRE_STORE=0: a single-replica deployment can use local disk');
putenv('HASHCOD_PROJECT_REQUIRE_STORE'); putenv('RAILWAY_ENVIRONMENT_ID');
putenv('HASHCOD_PROJECT_REQUIRE_STORE=1');
check(!constanciaProjectsReady(), 'HASHCOD_PROJECT_REQUIRE_STORE=1 forces the shared store');

[$url, $srv] = hcodHttpsServe(__DIR__ . '/fixtures/s3-fake.php', __DIR__ . '/fixtures', ['S3_DIR' => "$tmp/s3"]);
try {
    putenv('HASHCOD_PROJECT_S3_ENDPOINT=' . $url);
    $store = constanciaProjectStore();
    check($store !== null && $store['region'] === 'auto' && str_starts_with($store['endpoint'], 'https://'), 'an https endpoint with bucket and keys is used');
    check(constanciaProjectsReady(), 'with the shared store configured: ready');
    putenv('HASHCOD_PROJECT_REQUIRE_STORE');

    $pdo = constanciaDb();
    $sha = fn(string $s) => hash('sha512', $s);
    $page = '<!doctype html><h1>en todas las réplicas</h1>';
    $pdo->prepare('INSERT INTO constancias (number,year,seq,credential_id,holder_type,holder_name,asset_name,asset_type,version,ai_use,visibility,digest,merkle_root,manifest_json,credential_json,fingerprint,tsa_reply,tsa_gen_time,anchors_json,seal_seed,template_version,ledger_hash,cod,status,created_at) VALUES (?,2026,1,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        ->execute(['HC-2026-000001', 'urn:x', 'persona_fisica', 'Ana', 'obra', 'output', '1', 'generated', 'public', $sha($page), null, null, '{}', '00', 'x', '2026-11-05T00:00:00Z', '[]', '00', 't', '00', 'x', 'vigente', time()]);
    $row = $pdo->query("SELECT * FROM constancias WHERE number = 'HC-2026-000001'")->fetch(PDO::FETCH_ASSOC);
    $project = constanciaProjectCreate($pdo, 'u1', $row, 'replicas');
    constanciaProjectAddFile($pdo, $project, $row, 'index.html', $page);
    constanciaProjectAction($pdo, $project, $row, 'publish');
    check(is_file("$tmp/s3/" . $sha($page)) && file_get_contents("$tmp/s3/" . $sha($page)) === $page, 'an accepted file is written to the shared store');

    // another replica: no local copy → fetched from the store, checked, cached
    unlink(constanciaProjectBlobPath($sha($page)));
    $r = constanciaProjectResolve($pdo, 'replicas', 'GET', '/');
    check($r['status'] === 200 && file_get_contents($r['file']) === $page, 'a replica without the file serves it from the store');
    check(is_file(constanciaProjectBlobPath($sha($page))), 'and keeps it in its local cache');

    // a tampered object is never served
    unlink(constanciaProjectBlobPath($sha($page)));
    file_put_contents("$tmp/s3/" . $sha($page), '<h1>otra cosa</h1>');
    check(constanciaProjectResolve($pdo, 'replicas', 'GET', '/')['status'] === 503 && !is_file(constanciaProjectBlobPath($sha($page))), 'an object whose SHA-512 does not match: 503, not cached');
    unlink("$tmp/s3/" . $sha($page));
    check(constanciaProjectResolve($pdo, 'replicas', 'GET', '/')['status'] === 503, 'a missing object: 503');

    // the store must accept the file before the project records it
    putenv('HASHCOD_PROJECT_S3_KEY_ID=wrongkey');
    $other = '<p>segunda</p>';
    $pdo->prepare('UPDATE constancias SET digest = ? WHERE number = ?')->execute([$sha($other), 'HC-2026-000001']);
    $row = $pdo->query("SELECT * FROM constancias WHERE number = 'HC-2026-000001'")->fetch(PDO::FETCH_ASSOC);
    constanciaProjectAction($pdo, $project, $row, 'delete');
    $project = constanciaProjectCreate($pdo, 'u1', $row, 'replicas');
    $error = '';
    try { constanciaProjectAddFile($pdo, $project, $row, 'index.html', $other); } catch (InvalidArgumentException $e) { $error = $e->getMessage(); }
    check(str_contains($error, 'almacenamiento') && constanciaProjectFiles($pdo, 'HC-2026-000001') === [], 'store refuses (bad key): the upload fails and nothing is recorded');
} finally {
    hcodHttpsStop($srv);
    exec('rm -rf ' . escapeshellarg($tmp));
}
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
