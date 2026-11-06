<?php
declare(strict_types=1);
require_once dirname(__DIR__, 2) . '/hatch-share-page.php';

function check(bool $condition, string $message): void { if (!$condition) throw new RuntimeException($message); }
function fileRow(string $id = 'tsx', string $code = 'const answer = 42;'): array {
    return ['id' => $id, 'filename' => $id . '.tsx', 'label' => $id, 'lang' => 'tsx', 'code' => $code];
}
function stackPayload(array $files): array {
    return ['version' => 1, 'kind' => 'tust', 'label' => 'Tust prueba', 'files' => $files, 'ownerUid' => null, 'createdAt' => '2026-11-06T00:00:00Z'];
}

$unicode = "\xEF\xBB\xBF// Español 数学 🚀\r\n<p>Sin ejecutar</p>\r\n";
$files = [fileRow('tsx', $unicode), fileRow('python', '')];
check(hatchShareTustFiles($files) === $files, 'Exact Unicode/BOM/CRLF and empty file snapshots must survive.');
foreach ([null, false, 'files', [], [1 => fileRow()], [fileRow(), fileRow()], array_fill(0, 59, fileRow())] as $bad) {
    check(hatchShareTustFiles($bad) === null, 'Reject malformed list, duplicate IDs, or excess files.');
}
$max = [];
for ($i = 0; $i < 58; $i++) $max[] = fileRow('file-' . $i);
check(count(hatchShareTustFiles($max) ?? []) === 58, 'All 58 selected blocks may be shared.');
check(hatchShareTustFiles([fileRow('a', str_repeat('é', 40000))]) !== null, 'Exactly 80k UTF-8 bytes are allowed.');
check(hatchShareTustFiles([fileRow('a', str_repeat('é', 40000)), fileRow('b', 'x')]) === null, 'Aggregate bytes, not character counts, are bounded.');
foreach (['../evil.ts', 'dir/evil.ts', 'dir\\evil.ts', "evil\0.ts", '.', '..', str_repeat('f', 121)] as $filename) {
    $bad = fileRow(); $bad['filename'] = $filename;
    check(hatchShareTustFiles([$bad]) === null, 'Reject path/control/oversized filenames.');
}
foreach (['id' => [], 'lang' => ['tsx'], 'label' => str_repeat('é', 41), 'code' => false, 'filename' => null] as $key => $value) {
    $bad = fileRow(); $bad[$key] = $value;
    check(hatchShareTustFiles([$bad]) === null, 'Do not coerce malformed fields.');
}
$bad = fileRow(); $bad['code'] = "\xFF";
check(hatchShareTustFiles([$bad]) === null, 'Invalid UTF-8 cannot be persisted.');
$bad = fileRow(); $bad['oldCode'] = 'unselected original';
check(hatchShareTustFiles([$bad]) === null, 'Unknown source fields are rejected.');
$payload = stackPayload($files);
check(hatchShareTustPayload($payload) == $payload, 'Server metadata and selected order are preserved.');
$payload['version'] = '1';
check(hatchShareTustPayload($payload) === null, 'Version type is strict.');

$malicious = fileRow('tsx', '</code></pre><script>alert("x")</script><img src=x onerror=alert(1)>');
$malicious['filename'] = '<img onerror=x>.tsx';
$html = hatchSharePageHtml(stackPayload([$malicious, fileRow('css', 'body { color: black; }')]));
check(substr_count($html, '<article class="tust-card"') === 2, 'All and only selected files render.');
check(str_contains($html, 'Ver los 2 bloques') && str_contains($html, '<details class="tust-stack">'), 'The stack uses a keyboard-accessible native toggle.');
check(str_contains($html, '&lt;script&gt;') && !str_contains($html, '<script>'), 'Shared source never becomes markup or script.');
check(!str_contains($html, '<img onerror=x>'), 'Filenames are escaped.');
check(str_contains($html, 'prefers-reduced-motion') && str_contains($html, '@media print'), 'Accessible motion and print fallbacks remain present.');
check(str_contains($html, 'brand-mark') && substr_count($html, 'class="code-pixel"') === 16, 'Official mark and existing animated background remain.');
$legacy = hatchSharePageHtml(['filename' => 'old.tsx', 'label' => 'Old share', 'oldCode' => 'before', 'code' => '<script>after</script>', 'createdAt' => '2026-11-05']);
check(str_contains($legacy, 'hdv-line--add') && str_contains($legacy, 'hdv-line--remove') && str_contains($legacy, 'Old share'), 'Old links retain their diff view.');
check(!str_contains($legacy, '<script>after</script>'), 'Legacy escaping remains intact.');

// Exercise the real storage functions in a temporary root, with a deterministic Redis adapter.
$root = dirname(__DIR__, 2); $temp = sys_get_temp_dir() . '/hashcod-tust-' . bin2hex(random_bytes(6));
mkdir($temp, 0700, true);
$library = file_get_contents($root . '/hatch-share-lib.php');
$library = str_replace("require_once __DIR__ . '/hatch-share-tust.php';", 'require_once ' . var_export($root . '/hatch-share-tust.php', true) . ';', $library);
file_put_contents($temp . '/hatch-share-lib.php', $library);
file_put_contents($temp . '/shared-state.php', <<<'PHP'
<?php
function sharedStateConfigured(): bool { return $GLOBALS['testRedisConfigured'] ?? false; }
function sharedStateClaim($ns, $slug, $ttl): ?bool { return $GLOBALS['testRedisClaim'] ?? null; }
function sharedStateSetEx($ns, $slug, $json, $ttl): bool { if ($GLOBALS['testRedisStoreFail'] ?? false) return false; $GLOBALS['testRedisData'][$slug] = $json; return true; }
function sharedStateGet($ns, $slug): ?string { return $GLOBALS['testRedisData'][$slug] ?? null; }
function sharedStateDel($ns, $slug): void { $GLOBALS['testRedisReleased'][] = $slug; }
PHP);
try {
    require $temp . '/hatch-share-lib.php';
    $payload = stackPayload($files);
    check(hatchShareCreate('selected-stack', $payload) === 'created', 'Local stack creation works.');
    check(hatchShareGet('selected-stack') == $payload, 'The selected snapshot round-trips without mutation.');
    check(hatchShareCreate('selected-stack', $payload) === 'taken', 'Sharing never overwrites an existing slug.');
    $bad = $payload; $bad['files'] = [fileRow(), fileRow()];
    check(hatchShareCreate('invalid-stack', $bad) === 'invalid' && !is_file(hatchShareFile('invalid-stack')), 'Storage repeats validation before writing.');
    check(hatchShareCreate('legacy-share', ['code' => 'hello', 'filename' => 'old.js', 'label' => 'Old']) === 'created', 'Legacy single-file creation remains supported.');
    $GLOBALS['testRedisConfigured'] = true;
    check(hatchShareCreate('redis-unavailable', $payload) === 'error', 'Configured Redis failure cannot create an unreadable local fallback.');
    check(!is_file(hatchShareFile('redis-unavailable')), 'No replica-local fallback was written.');
    $GLOBALS['testRedisClaim'] = true;
    $GLOBALS['testRedisStoreFail'] = true;
    check(hatchShareCreate('redis-write-fail', $payload) === 'error', 'A claimed slug with a failed data write is not reported as created.');
    check(in_array('redis-write-fail', $GLOBALS['testRedisReleased'] ?? [], true), 'A failed data write releases its claimed slug.');
    $GLOBALS['testRedisStoreFail'] = false;
    check(hatchShareCreate('redis-stack', $payload) === 'created' && hatchShareGet('redis-stack') == $payload, 'Configured Redis preserves the same selected snapshot.');
} finally {
    foreach (glob($temp . '/data_storage/hatch-share/*') ?: [] as $file) unlink($file);
    @rmdir($temp . '/data_storage/hatch-share'); @rmdir($temp . '/data_storage');
    foreach (glob($temp . '/*') ?: [] as $file) if (is_file($file)) unlink($file);
    @rmdir($temp);
}
echo "PASS: strict Tust bounds/types/UTF-8, exact selected snapshots, escaping, legacy diff and storage, authoritative Redis failure.\n";
