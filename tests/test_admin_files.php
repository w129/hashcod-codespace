<?php
/** Admin access to uploaded Files documents: which service key may be used (same project only) and viewer mapping. */
$root = dirname(__DIR__);
require_once $root . '/admin-files-lib.php';
$failed = 0;
function check($ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }
foreach (['HASHCOD_SHARED_CLOUD_SERVICE_KEY', 'HASHCOD_AUTH_SUPABASE_URL', 'HASHCOD_AUTH_SUPABASE_SERVICE_KEY', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'HASHCOD_SHARED_CLOUD_URL'] as $n) putenv($n);
$project = adminFilesProjectOrigin();
check($project === 'https://azzzmfwoqcbvsfjvmqyz.supabase.co', 'the Files project is the edge function project');
check(adminFilesStorageConfig()['key'] === '' && str_contains(adminFilesStorageConfig()['reason'], 'HASHCOD_SHARED_CLOUD_SERVICE_KEY'), 'no key: explains what to add');
putenv('HASHCOD_AUTH_SUPABASE_URL=https://other-project.supabase.co'); putenv('HASHCOD_AUTH_SUPABASE_SERVICE_KEY=sk-other');
check(adminFilesStorageConfig()['key'] === '', 'a service key of ANOTHER project is never used for Files');
putenv('HASHCOD_AUTH_SUPABASE_URL=https://azzzmfwoqcbvsfjvmqyz.supabase.co/');
$c = adminFilesStorageConfig();
check($c['key'] === 'sk-other' && $c['source'] === 'HASHCOD_AUTH_SUPABASE_SERVICE_KEY' && $c['url'] === $project, 'the auth service key is used when its project is the Files project');
putenv('HASHCOD_SHARED_CLOUD_SERVICE_KEY=sk-files');
check(adminFilesStorageConfig()['key'] === 'sk-files', 'a dedicated HASHCOD_SHARED_CLOUD_SERVICE_KEY wins');
check(adminFilesViewer(['name' => 'a.pdf', 'type' => 'application/pdf', 'size' => 10]) === 'pdf', 'PDF viewer');
check(adminFilesViewer(['name' => 'f.png', 'type' => 'image/png', 'size' => 10]) === 'image', 'image viewer');
check(adminFilesViewer(['name' => 'config.json', 'type' => 'application/json', 'size' => 10]) === 'code', 'code viewer for JSON');
check(adminFilesViewer(['name' => 'x.svg', 'type' => 'image/svg+xml', 'size' => 10]) === 'code', 'SVG is shown as source, never rendered');
check(adminFilesViewer(['name' => 'app.exe', 'type' => 'application/octet-stream', 'size' => 10]) === null, 'binaries are download-only');
echo $failed === 0 ? "OK admin files\n" : "FAILED: $failed\n";
exit($failed === 0 ? 0 : 1);
