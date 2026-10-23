<?php
/** Anatomy generator: the LLM only ever returns data, never markup; every field is re-validated here. */
$_SERVER['HTTP_HOST'] = '127.0.0.1:8099';
require_once __DIR__ . '/../security.php';
require_once __DIR__ . '/../mldsa-access.php';
require_once __DIR__ . '/../platform-period-lib.php';
require_once __DIR__ . '/../anatomy-ai.php';

$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }

$validModule = ['label' => 'Cubeta', 'color' => 'amber', 'height' => 40, 'knob' => true, 'readout' => '42/100'];
$validScene = ['title' => 'Rate limiter', 'hint' => 'Pasa el cursor', 'modules' => [$validModule, array_merge($validModule, ['label' => 'Salida'])], 'connections' => [['from' => 0, 'to' => 1]]];

check(anatomyValidateScene($validScene) !== null, 'accepts a well-formed scene');
check(anatomyValidateScene('not an array') === null, 'rejects a non-array payload');
check(anatomyValidateScene(array_merge($validScene, ['title' => str_repeat('a', 81)])) === null, 'title length bounded');
check(anatomyValidateScene(array_merge($validScene, ['modules' => [$validModule]])) === null, 'needs at least 2 modules');
check(anatomyValidateScene(array_merge($validScene, ['modules' => array_fill(0, 9, $validModule)])) === null, 'at most 8 modules');
check(anatomyValidateScene(array_merge($validScene, ['modules' => [array_merge($validModule, ['color' => 'ultraviolet']), $validModule]])) === null, 'color must be in the fixed palette');
check(anatomyValidateScene(array_merge($validScene, ['modules' => [array_merge($validModule, ['height' => 5]), $validModule]])) === null, 'height is bounded 16-90');
check(anatomyValidateScene(array_merge($validScene, ['modules' => [array_merge($validModule, ['height' => '40']), $validModule]])) === null, 'height must be an int, not a numeric string');
check(anatomyValidateScene(array_merge($validScene, ['connections' => [['from' => 0, 'to' => 0]]])) === null, 'a module cannot connect to itself');
check(anatomyValidateScene(array_merge($validScene, ['connections' => [['from' => 0, 'to' => 5]]])) === null, 'connection indices must point at real modules');
check(anatomyValidateScene(array_merge($validScene, ['connections' => array_fill(0, 11, ['from' => 0, 'to' => 1])])) === null, 'at most 10 connections');
$withoutKnob = $validModule;
unset($withoutKnob['knob']);
$clean = anatomyValidateScene(array_merge($validScene, ['modules' => [$validModule, $withoutKnob]]));
check($clean['modules'][0]['knob'] === true && $clean['modules'][1]['knob'] === false, 'knob defaults to false and is coerced to a strict bool');

check(anatomyExtractJson('Here you go:' . "\n```json\n" . json_encode($validScene) . "\n```") !== null, 'extracts JSON wrapped in prose/markdown fences');
check(anatomyExtractJson('no json here') === null, 'returns null when there is nothing to extract');
check(anatomyExtractJson('{"broken": ') === null, 'returns null on truncated JSON rather than guessing');

// anatomyGenerateFor() is the pure request/response core (no php://input, no headers) behind /api/anatomy/generate.
[$status, $body] = anatomyGenerateFor('cómo funciona un limitador de tasa');
check($status === 401 && ($body['code'] ?? '') === 'no_key', 'without a configured key, generate fails closed with no_key (never calls the provider)');

$_COOKIE['hashcod_platform_period_v1'] = mldsaSeal(['kind' => 'platform-period-v1', 'host' => mldsaHost(), 'state' => 'active', 'token' => 'period-A']);
nbaiSetCookie(['provider' => 'anthropic', 'model' => 'claude-sonnet-5-5', 'apiKey' => 'sk-test-' . str_repeat('k', 30)]);

$GLOBALS['NBAI_TRANSPORT'] = fn($config, $system, $messages) => [json_encode($GLOBALS['anatomyFixtureScene']), null];

$GLOBALS['anatomyFixtureScene'] = $validScene;
[$status, $body] = anatomyGenerateFor('cómo funciona un limitador de tasa');
check($status === 200 && ($body['ok'] ?? false) === true && isset($body['scene']['modules']), 'a well-formed completion returns a validated scene');
check(strpos($GLOBALS['anatomyFixtureScene']['title'] ?? '', '<') === false, 'sanity: fixture title has no markup to begin with');

$GLOBALS['anatomyFixtureScene'] = ['title' => 'x']; // missing modules entirely
[$status, $body] = anatomyGenerateFor('otra idea');
check($status === 502 && ($body['ok'] ?? true) === false && ($body['code'] ?? '') === 'invalid_scene', 'a malformed completion fails closed instead of fabricating a scene');

[$status, $body] = anatomyGenerateFor(str_repeat('a', 601));
check($status === 400 && ($body['code'] ?? '') === 'bad_request', 'prompt length is bounded');
[$status, $body] = anatomyGenerateFor('   ');
check($status === 400 && ($body['code'] ?? '') === 'bad_request', 'blank prompt is rejected');

unset($GLOBALS['NBAI_TRANSPORT']);
check(anatomyHandleApi('/api/unrelated') === false, 'unrelated routes are left for other handlers');

echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
