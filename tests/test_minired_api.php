<?php
declare(strict_types=1);
require_once dirname(__DIR__) . '/minired-api.php';
$checks = 0;
function miniredCheck(bool $condition, string $name): void {
    global $checks; $checks++;
    if (!$condition) throw new RuntimeException('FAIL: ' . $name);
}
function miniredReject(callable $call, string $code, string $name): void {
    try { $call(); } catch (MiniredPublicError $error) { miniredCheck($error->publicCode === $code, $name); return; }
    miniredCheck(false, $name);
}
$now = 1800000000;
$uid = '12345678-1234-1234-1234-123456789abc';
$session = ['uid' => $uid, 'exp' => $now + 3600, 'ca' => $now - 3600, 'ep' => 3];
$period = ['state' => 'active', 'expiresAt' => $now + 600, 'proExpiresAt' => $now - 1, 'trialEndsAt' => $now + 300];
$cookie = ['uid' => $uid, 'mode' => 'cookie', 'session' => $session, 'period' => $period, 'host' => 'hashcod.example', 'origin' => 'https://hashcod.example', 'policy' => 'v1'];
$bearer = ['uid' => $uid, 'mode' => 'bearer'];
$claims = miniredClientClaims($session, $period, $cookie['host'], $cookie['origin'], 'v1', $now);
miniredCheck($claims !== null && $claims['exp'] === $now + 300, 'token expires at tools expiry');
miniredCheck(miniredValidateClientClaims($claims, $cookie['host'], $cookie['origin'], 'v1', $now, fn($s) => $s['uid'] === $uid && $s['ep'] === 3) !== null, 'valid account bound capability');
foreach ([['scope' => 'platform'], ['host' => 'evil.example'], ['origin' => 'http://hashcod.example'], ['policy' => 'old'], ['uid' => 'owner'], ['ep' => '3'], ['iat' => $now + 1], ['exp' => $now], ['exp' => $now + 901], ['tools_until' => $now + 1], ['ca' => $now + 1]] as $patch) {
    miniredCheck(miniredValidateClientClaims(array_replace($claims, $patch), $cookie['host'], $cookie['origin'], 'v1', $now, fn() => true) === null, 'reject altered claim ' . array_key_first($patch));
}
miniredCheck(miniredValidateClientClaims($claims, $cookie['host'], $cookie['origin'], 'v1', $now, fn() => false) === null, 'revoked account rejects capability');
miniredCheck(miniredClientClaims($session, array_replace($period, ['trialEndsAt' => $now]), $cookie['host'], $cookie['origin'], 'v1', $now) === null, 'expired tools cannot issue capability');
miniredCheck(miniredBearerHeader([]) === null, 'missing Authorization distinct');
foreach (['', 'Basic abc', 'Bearer a.b extra', "Bearer a.b\n", 'Bearer'] as $header) miniredCheck(miniredBearerHeader(['HTTP_AUTHORIZATION' => $header]) === false, 'malformed Authorization fails closed');
miniredCheck(miniredBearerHeader(['HTTP_AUTHORIZATION' => 'Bearer a.b']) === 'a.b', 'bearer parsed');
$server = ['HTTP_ORIGIN' => $cookie['origin'], 'HTTP_SEC_FETCH_SITE' => 'same-origin'];
miniredCheck(miniredOriginAllowed($server, $cookie['origin'], false, true), 'same origin cookie mutation');
foreach (['https://hashcod.example.evil', 'http://hashcod.example', 'https://hashcod.example:443', 'null', "https://hashcod.example\n"] as $origin) miniredCheck(!miniredOriginAllowed(array_replace($server, ['HTTP_ORIGIN' => $origin]), $cookie['origin'], true, true), 'strict origin with bearer');
foreach (['same-site', 'cross-site'] as $site) miniredCheck(!miniredOriginAllowed(array_replace($server, ['HTTP_SEC_FETCH_SITE' => $site]), $cookie['origin'], true, true), 'foreign fetchsite bearer denied');
miniredCheck(!miniredOriginAllowed([], $cookie['origin'], false, true), 'cookie CLI mutation rejected');
miniredCheck(miniredOriginAllowed([], $cookie['origin'], true, true), 'native bearer client allowed');
miniredCheck(miniredExpectedOrigin(['HTTP_HOST' => 'hashcod.example', 'REMOTE_ADDR' => '8.8.8.8', 'HTTP_X_FORWARDED_PROTO' => 'https']) === 'http://hashcod.example', 'untrusted forwarded TLS ignored');
miniredCheck(miniredExpectedOrigin(['HTTP_HOST' => 'hashcod.example', 'REMOTE_ADDR' => '127.0.0.1', 'HTTP_X_L8_RAILWAY_PROTO' => 'https']) === $cookie['origin'], 'local proxy TLS honored');
miniredCheck(miniredExpectedOrigin(['HTTP_HOST' => "hashcod.example\n"]) === null, 'bad host rejected');
$calls = [];
$deps = ['now' => $now, 'gate' => fn($code) => $code === 'ABCDEF12', 'seal' => fn($data) => 'signed-capability',
    'proxy' => function ($operation, $payload, $owner) use (&$calls) { $calls[] = [$operation, $payload, $owner]; return ['status' => 200, 'data' => ['ok' => true, 'active' => true]]; }];
$request = fn($path, $body = []) => ['method' => 'POST', 'path' => $path, 'body' => $body];
$connection = miniredHandle($request('/api/minired/connection', ['factory_code' => 'ABCDEF12']), $cookie, $deps)['data'];
miniredCheck($connection['expires_in'] === 300 && $connection['base_url'] === $cookie['origin'] && $connection['token'] === 'signed-capability', 'clock safe scoped connection and platform URL');
miniredReject(fn() => miniredHandle($request('/api/minired/connection', ['factory_code' => 'ABCDEF12']), $bearer, $deps), 'cookie_session_required', 'bearer cannot mint');
miniredReject(fn() => miniredHandle($request('/api/minired/connection', ['factory_code' => '00000000']), $cookie, $deps), 'factory_code_required', 'issuance gate checked');
miniredReject(fn() => miniredHandle($request('/api/v1/predict', ['skills' => ['python']]), ['uid' => 'anonymous', 'mode' => 'cookie'], $deps), 'authentication_required', 'no anonymous identity');
miniredHandle($request('/api/v1/predict', ['skills' => [' python ', 'python', 'docker'], 'owner' => 'attacker']), $bearer, $deps);
miniredCheck(end($calls) === ['predict', ['skills_usuario' => ['python', 'docker']], $uid], 'native alias skills normalized and owner server selected');
miniredReject(fn() => miniredHandle($request('/api/predecir-rol', ['skills_usuario' => ['python'], 'skills' => ['docker']]), $bearer, $deps), 'ambiguous_skills', 'ambiguous aliases rejected');
foreach ([[], [''], [42], ['bad' => 'python'], ["python\0"]] as $skills) miniredReject(fn() => miniredHandle($request('/api/predecir-rol', ['skills' => $skills]), $bearer, $deps), 'invalid_skills', 'skills input validated');
miniredCheck(miniredSkills([str_repeat('界', 160)]) === [str_repeat('界', 160)], 'Unicode skill character limit matches core');
miniredReject(fn() => miniredSkills([str_repeat('界', 161)]), 'invalid_skills', 'skill character limit enforced');
miniredReject(fn() => miniredSkills(["py\u{200B}thon"]), 'invalid_skills', 'Unicode format controls rejected');
miniredCheck(miniredText(str_repeat('界', 200), 200), 'Unicode role character limit matches core');
$package = $request('/api/desplegar');
$package['files'] = ['modelo_onnx' => 'binary-model', 'metadata' => '{"skills_map":{"python":0},"roles_map":{"0":"Developer"}}', 'vector_index' => '{}'];
$package['model_sha256'] = hash('sha256', 'binary-model');
$posted = miniredHandle($package, $bearer, $deps)['data'];
$sent = end($calls);
miniredCheck($sent[0] === 'package' && base64_decode($sent[1]['model_base64']) === 'binary-model' && is_object($sent[1]['metadata']), 'native ONNX pair sent together');
miniredCheck($posted['vector_index_activated'] === false && !isset($sent[1]['vector_index']), 'vector index explicitly ignored');
$before = count($calls);
miniredReject(fn() => miniredHandle(array_replace($package, ['model_sha256' => str_repeat('0', 64)]), $bearer, $deps), 'model_hash_mismatch', 'mismatched hash never forwarded');
miniredCheck(count($calls) === $before, 'invalid pair does not touch core');
$ambiguous = $package; $ambiguous['files']['model'] = 'other';
miniredReject(fn() => miniredHandle($ambiguous, $bearer, $deps), 'ambiguous_model', 'dual models rejected');
$bad = $package; $bad['files']['metadata'] = '[]';
miniredReject(fn() => miniredHandle($bad, $bearer, $deps), 'invalid_metadata', 'metadata requires object');
$bad = $package; $bad['files']['modelo_onnx'] = str_repeat('a', 8 * 1024 * 1024 + 1);
miniredReject(fn() => miniredHandle($bad, $bearer, $deps), 'invalid_package', 'model size enforced');
$feedback = $request('/api/minired/feedback', ['prediction_id' => 'prediction-abc', 'rol_correcto' => 'Arquitecto Cloud', 'owner' => 'attacker']);
miniredHandle($feedback, $bearer, $deps);
miniredCheck(end($calls) === ['feedback', ['rol_correcto' => 'Arquitecto Cloud', 'prediction_id' => 'prediction-abc'], $uid], 'feedback cannot choose owner');
$export = ['path' => '/api/exportar-yaml-aprendido', 'method' => 'GET', 'query' => ['after' => '42', 'limit' => '500']];
miniredHandle($export, $bearer, $deps);
miniredCheck(end($calls) === ['export', ['after' => 42, 'limit' => 500], $uid], 'bounded incremental export');
foreach ([['after' => '-1'], ['limit' => '501'], ['after' => ['0']], ['after' => '1e3'], ['limit' => '0']] as $query) miniredReject(fn() => miniredHandle(array_replace($export, ['query' => $query]), $bearer, $deps), 'invalid_cursor', 'invalid export cursor');
$failed = $deps; $failed['proxy'] = fn() => ['status' => 500, 'data' => ['ok' => false, 'error' => 'secret internal traceback']];
try { miniredHandle($request('/api/v1/predict', ['skills' => ['python']]), $bearer, $failed); } catch (MiniredPublicError $error) {
    miniredCheck($error->status === 503 && !str_contains($error->getMessage(), 'traceback'), 'upstream failures sanitized');
}
$temporary = tempnam(sys_get_temp_dir(), 'minired-api-'); file_put_contents($temporary, 'model');
try { miniredReject(fn() => miniredReadUpload(['error' => UPLOAD_ERR_OK, 'size' => 5, 'tmp_name' => $temporary], 100), 'invalid_upload', 'production rejects forged non-upload temp file'); }
finally { unlink($temporary); }
miniredReject(fn() => miniredHandle(['path' => '/api/minired/status', 'method' => 'POST'], $bearer, $deps), 'method_not_allowed', 'method bound to route');

$rolesSkills = ['roles' => [['nombre' => 'Arquitecto Cloud', 'comportamiento_a' => 0.8, 'skills' => ['python', 'docker']], ['nombre' => 'Analista', 'skills' => ['sql']]]];
$train = $request('/api/minired/entrenar-mrn-a01', ['roles_skills' => $rolesSkills, 'epocas' => 300, 'owner' => 'attacker']);
miniredReject(fn() => miniredHandle($train, $cookie, $deps), 'factory_code_required', 'training requires the factory gate in cookie mode');
miniredHandle(array_replace($train, ['body' => array_replace($train['body'], ['factory_code' => 'ABCDEF12'])]), $cookie, $deps);
miniredCheck(end($calls) === ['train_mrn_a01', ['roles_skills' => $rolesSkills, 'epocas' => 300], $uid], 'training payload forwarded without client-chosen owner');
miniredHandle($train, $bearer, $deps);
miniredCheck(end($calls) === ['train_mrn_a01', ['roles_skills' => $rolesSkills, 'epocas' => 300], $uid], 'native bearer client can train without the cookie gate');
foreach ([['epocas' => 9], ['epocas' => 601], ['epocas' => 'x']] as $patch) {
    miniredReject(fn() => miniredHandle(array_replace($train, ['body' => array_replace($train['body'], $patch)]), $bearer, $deps), 'invalid_epochs', 'epocas bounded to 10-600');
}
miniredReject(fn() => miniredHandle(array_replace($train, ['body' => array_replace($train['body'], ['roles_skills' => 'not-an-object'])]), $bearer, $deps), 'invalid_roles_skills', 'roles_skills must be an object');
miniredReject(fn() => miniredHandle(array_replace($train, ['body' => array_replace($train['body'], ['roles_skills' => ['roles' => [['nombre' => str_repeat('x', 600_000)]]]])]), $bearer, $deps), 'invalid_roles_skills', 'oversized roles_skills rejected before reaching the engine');
echo "Minired public API checks passed ($checks).\n";
