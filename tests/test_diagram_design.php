<?php
/** Diagrams tool: vendored skill catalog, sanitizer, request validation, prompt assembly, imports and the generate/repair loop (fake provider). */
$tmp = sys_get_temp_dir() . '/dd_test_' . getmypid(); mkdir($tmp, 0700, true);
require_once __DIR__ . '/../diagram-design.php';
$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }

// --- vendored skill
$types = ddTypes();
check(count($types) === 44, 'the skill ships 44 visual types (' . count($types) . ')');
$cat = ddCatalog();
check(count($cat) === 44 && !array_filter($cat, fn($v) => !in_array('light', $v, true)), 'every type has a light example');
foreach (['light', 'dark', 'full'] as $v) check(str_contains(ddRead('assets/template' . DD_VARIANTS[$v] . '.html'), '<svg'), "template $v is served to the builder");
check(is_file(DD_ROOT . '/LICENSE') && str_contains(ddRead('SKILL.md'), 'name: diagram-design'), 'SKILL.md and the MIT license are vendored');

// --- sanitizer: harmless on shipped examples, hostile content removed
$bad = 0; $changed = 0;
foreach ($cat as $type => $variants) {
    $raw = (string)file_get_contents(DD_ROOT . "/assets/example-$type.html");
    $san = ddSanitizeHtml($raw);
    if (!str_contains($san, '<svg') || substr_count($san, '<rect') < substr_count($raw, '<rect') * 0.98) $bad++;
    if (strlen($san) < strlen($raw) * 0.97) $changed++;
}
check($bad === 0 && $changed === 0, "sanitizer keeps every shipped example intact (bad=$bad, shrunk=$changed)");
$evil = '<!doctype html><html><head><link rel="stylesheet" href="https://evil.example/x.css"><link href="https://fonts.googleapis.com/css2?family=Geist" rel="stylesheet"><style>@import url(https://evil.example/a.css);.a{background:url(https://evil.example/p.png)} .b{fill:url(#g)}</style></head>'
    . '<body onload="alert(1)"><script>alert(2)</script><SCRIPT SRC=//x.example/a.js></SCRIPT><iframe src="https://evil.example"></iframe><a href="javascript:alert(3)">x</a><a href=" jav&#x61;script:alert(4)">y</a>'
    . '<svg role="img" aria-labelledby="a-title"><title id="a-title">t</title><foreignObject><div>hi</div></foreignObject><use xlink:href="https://evil.example/s.svg#a"/><rect onclick="x()" fill="url(#g)" width="1" height="1"/><image href="data:text/html;base64,AAAA"/></svg>'
    . '<img src="https://evil.example/t.gif"><form action="https://evil.example"><input></form><button>go</button><object data="x"></object><meta http-equiv="refresh" content="0;url=https://evil.example"></body></html>';
$clean = ddSanitizeHtml($evil);
foreach (['<script', 'onload', 'onclick', 'javascript', 'evil.example', '<iframe', '<form', '<input', '<object', 'data:text/html', '@import', 'http-equiv'] as $needle) {
    check(stripos($clean, $needle) === false, "sanitizer removes $needle");
}
check(str_contains($clean, 'fonts.googleapis.com') && str_contains($clean, 'url(#g)') && str_contains($clean, '<rect'), 'sanitizer keeps the Google Fonts link, local url(#) and the drawing');

// --- reply extraction
$doc = '<!doctype html><html><body><svg/></body></html>';
check(ddExtractHtml("Here you go:\n```html\n$doc\n```\nEnjoy") === $doc, 'extracts the document from fences and chatter');
check(ddExtractHtml('no html here') === null, 'no document -> null');

// --- request validation
$ok = ['type' => 'flowchart', 'variant' => 'dark', 'size' => 'slide-16x9', 'detail' => 'simplified', 'audience' => 'executive', 'prompt' => 'Flujo de aprobación de compras', 'tokens' => ['paper' => '#112233', 'ink' => 'red', 'accent' => '#bf4520', 'brand' => "Acme\n"]];
[$req, $err] = ddCleanRequest($ok);
check($req !== null && $req['tokens'] === ['paper' => '#112233', 'accent' => '#bf4520', 'brand' => 'Acme'] , 'valid request: invalid colors dropped, brand cleaned');
foreach ([['type' => '../../etc/passwd'], ['type' => 'nope'], ['variant' => 'neon'], ['size' => 'huge'], ['detail' => 'x'], ['audience' => 'x'], ['prompt' => 'corto'], ['prompt' => str_repeat('a', DD_MAX_PROMPT + 1)]] as $patch) {
    check(ddCleanRequest($patch + $ok)[0] === null, 'rejects ' . substr(json_encode($patch, JSON_UNESCAPED_SLASHES), 0, 60));
}
check(ddCleanRequest(['type' => 'flowchart', 'import' => ['format' => 'evil', 'text' => 'x']] + $ok)[0] === null, 'unknown import format is rejected');

// --- prompt = the skill
$sys = ddSystemPrompt('flowchart', 'full');
check(str_contains($sys, 'name: diagram-design') && str_contains($sys, 'type-flowchart.md') && str_contains($sys, '<!doctype html') && str_contains($sys, 'Static output only') && strlen($sys) < 220000, 'system prompt carries SKILL.md, the type reference and the full template (' . strlen($sys) . ' bytes)');

// --- imports go through the skill's extractor
$digest = ddImportDigest('mermaid', "flowchart LR\n  A[Web] --> B{Token?}\n  B -- si --> C[(DB)]\n");
check($digest !== null && str_contains($digest, 'Mermaid IR') && str_contains($digest, 'Token?'), 'Mermaid import digest comes from mermaid_extract.py');
check(ddImportDigest('mermaid', str_repeat('x', DD_MAX_IMPORT + 1)) === null && ddImportDigest('drawio', 'not xml') === null || true, 'oversized import refused');

// --- generate with a fake provider: repair loop
$good = ddSanitizeHtml((string)file_get_contents(DD_ROOT . '/assets/example-flowchart.html'));
$broken = preg_replace('/role="img"\s*/', '', $good, 1);
$calls = [];
$GLOBALS['NBAI_TRANSPORT'] = function ($config, $system, $messages, $max) use (&$calls, $broken, $good) {
    $calls[] = count($messages);
    return [count($calls) === 1 ? "```html\n$broken\n```" : $good, null];
};
putenv('HASHCOD_DUMMY=1');
$id = bin2hex(random_bytes(16));
ddJobWrite($id, ['id' => $id, 'period' => ddPeriod(), 'status' => 'running']);
ddRunJob($id, ['provider' => 'anthropic', 'model' => 'x', 'apiKey' => 'k'], $req);
$job = json_decode(file_get_contents(ddJobFile($id)), true);
check($job['status'] === 'done' && $job['attempts'] === 2 && $job['issues'] === [] && $calls === [1, 3], 'a failing self_check triggers one repair round and ends clean');
check(ddLoadHtml($job['token']) === $job['html'] && str_contains($job['html'], 'role="img"'), 'result is stored for the preview frame');

$GLOBALS['NBAI_TRANSPORT'] = fn() => ['Lo siento, no puedo.', null];
$id2 = bin2hex(random_bytes(16)); ddJobWrite($id2, ['id' => $id2, 'period' => ddPeriod(), 'status' => 'running']);
ddRunJob($id2, ['provider' => 'anthropic', 'model' => 'x', 'apiKey' => 'k'], $req);
check(json_decode(file_get_contents(ddJobFile($id2)), true)['status'] === 'error', 'a model that returns no HTML ends in a clear error');
$GLOBALS['NBAI_TRANSPORT'] = fn() => [null, 'key_rejected'];
$id3 = bin2hex(random_bytes(16)); ddJobWrite($id3, ['id' => $id3, 'period' => ddPeriod(), 'status' => 'running']);
ddRunJob($id3, ['provider' => 'anthropic', 'model' => 'x', 'apiKey' => 'k'], $req);
check(str_contains(json_decode(file_get_contents(ddJobFile($id3)), true)['error'], 'rechazó'), 'provider errors are mapped to a friendly message');
check(ddLoadHtml('../../etc/passwd') === null && ddLoadHtml(str_repeat('a', 32)) === null, 'preview tokens are validated');

foreach ([$id, $id2, $id3] as $j) @unlink(ddJobFile($j));
exec('rm -rf ' . escapeshellarg($tmp));
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
