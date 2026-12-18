<?php
declare(strict_types=1);
// Aceptación de las Políticas de uso guardada en la cuenta (policy-consent-lib.php): una cuenta que ya aceptó recibe su cookie en otro
// navegador, la aceptación de un navegador pasa a la cuenta, una versión nueva vuelve a pedirla y la barra no se dibuja una vez aceptada.
// Usa un servidor PHP local en lugar de Supabase Auth (tests/fixtures/gotrue-admin-stub.php).
putenv('REDIS_URL'); putenv('L8_SHARED_STATE_URL'); putenv('HASHCOD_STATE_DATABASE_URL'); putenv('HASHCOD_SEAL_DATABASE_URL');
putenv('HASHCOD_REQUIRE_LOGIN'); putenv('L8_CODE_ACCESS_REQUIRED=0');
$count = 0;
function check($value, string $name): void { global $count; if (!$value) { fwrite(STDERR, "FAIL: $name\n"); exit(1); } $count++; }

$stateFile = tempnam(sys_get_temp_dir(), 'gotrue');
$cacheDir = sys_get_temp_dir() . '/hc-policy-consent-cache-' . bin2hex(random_bytes(6));   // a fresh cache per run
putenv('HASHCOD_CACHE_DIR=' . $cacheDir);
$port = 20000 + random_int(0, 20000);
$uidA = '11111111-2222-4333-8444-555555555555';   // accepted on another device
$uidB = '66666666-7777-4888-9999-aaaaaaaaaaaa';   // never accepted
$receipt = '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f';
function stubState(array $s = null): array { global $stateFile; if ($s !== null) file_put_contents($stateFile, json_encode($s)); return json_decode((string)file_get_contents($stateFile), true); }
$proc = proc_open([PHP_BINARY, '-S', "127.0.0.1:$port", __DIR__ . '/fixtures/gotrue-admin-stub.php'], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes, null, ['GOTRUE_STUB_STATE' => $stateFile] + getenv());
register_shutdown_function(function () use ($proc, $stateFile, $cacheDir) { proc_terminate($proc); @unlink($stateFile); exec('rm -rf ' . escapeshellarg($cacheDir)); });
for ($i = 0; $i < 50 && !@fsockopen('127.0.0.1', $port); $i++) usleep(100000);

putenv("HASHCOD_AUTH_SUPABASE_URL=http://127.0.0.1:$port");
putenv('HASHCOD_AUTH_SUPABASE_KEY=publishable-test');
putenv('HASHCOD_AUTH_SUPABASE_SERVICE_KEY=service-test');
$_SERVER['HTTP_HOST'] = '127.0.0.1';
require dirname(__DIR__) . '/mldsa-access.php';
require_once dirname(__DIR__) . '/policy-consent-lib.php';
require_once dirname(__DIR__) . '/platform-auth-lib.php';

function signIn(string $uid): void {
    $_COOKIE = [HASHCOD_AUTH_COOKIE => mldsaSeal(['kind' => 'auth-v1', 'host' => mldsaHost(), 'uid' => $uid, 'email' => 'a@b.c', 'exp' => time() + 3600, 'ca' => 0, 'ep' => 0, 'guestUntil' => 0])];
}
function accepted(string $version = POLICY_CONSENT_VERSION) { global $receipt; return ['version' => $version, 'receipt' => $receipt, 'acceptedAt' => 1790000000]; }

stubState(['users' => [$uidA => ['id' => $uidA, 'app_metadata' => ['provider' => 'email', POLICY_CONSENT_META_KEY => accepted()]], $uidB => ['id' => $uidB, 'app_metadata' => ['provider' => 'email']]], 'gets' => 0, 'puts' => 0]);

// La cuenta ya aceptó en otro dispositivo: este navegador, sin cookie, recibe la aceptación y la barra no se dibuja.
check(policyConsentFromUser(['app_metadata' => [POLICY_CONSENT_META_KEY => accepted()]]) === ['receipt' => $receipt, 'acceptedAt' => 1790000000], 'lee la aceptación de la cuenta');
check(policyConsentFromUser(['app_metadata' => [POLICY_CONSENT_META_KEY => accepted('2025.01.01-1')]]) === null, 'una versión anterior no cuenta: las políticas nuevas se vuelven a pedir');
signIn($uidA);
check(!policyConsentValid(), 'navegador nuevo, sin cookie de aceptación');
$html = mldsaGateHtml('/', true);
check(policyConsentValid() && policyConsentData()['receipt'] === $receipt, 'la cuenta devuelve la aceptación a este navegador');
check(str_contains($html, 'data-hashcod-policy-consent="1"') && !str_contains($html, 'id="d5PreviewPolicyFooter"'), 'aceptada: la página sale sin la barra');
check(str_contains($html, 'first-screen-mobile.css?v=20261218-policy-bar1'), 'la hoja que oculta la barra al aceptar se pide de nuevo');
check(str_contains((string)file_get_contents(dirname(__DIR__) . '/components/first-screen-mobile.css'), 'body[data-hashcod-policy-consent="1"] #d5PreviewPolicyFooter'), 'la barra se oculta en cuanto se acepta, sin recargar');

// La cuenta no ha aceptado: la barra sigue y no se pregunta al servicio en cada página.
signIn($uidB);
$gets = stubState()['gets'];
$html = mldsaGateHtml('/', true);
check(!policyConsentValid() && str_contains($html, 'id="d5PreviewPolicyFooter"') && !str_contains($html, 'data-hashcod-policy-consent="1"'), 'sin aceptar: la barra se muestra');
mldsaGateHtml('/', true);
check(stubState()['gets'] <= $gets + 1, 'la respuesta negativa se recuerda un momento');

// Acepta en este navegador (cookie) y la aceptación pasa a la cuenta, con versión, recibo, fecha y huella del texto.
check(policyConsentSaveToAccount($uidB, ['receipt' => $receipt, 'acceptedAt' => 1790000100]), 'guarda en la cuenta');
$meta = stubState()['users'][$uidB]['app_metadata'];
check(($meta['provider'] ?? '') === 'email', 'no toca el resto de app_metadata');
check(($meta[POLICY_CONSENT_META_KEY] ?? null) === ['version' => POLICY_CONSENT_VERSION, 'receipt' => $receipt, 'acceptedAt' => 1790000100, 'policySha256' => hashcodPlatformPoliciesSha256()], 'cuenta: versión, recibo, fecha y huella');

// Al iniciar sesión: la cuenta con aceptación pone la cookie; un navegador que aceptó antes de entrar se la pasa a una cuenta sin ella.
$_COOKIE = [];
policyConsentOnLogin($uidA, stubState()['users'][$uidA]);
check(policyConsentValid(), 'al entrar, la cuenta que ya aceptó no vuelve a ver la barra');
$s = stubState(); unset($s['users'][$uidB]['app_metadata'][POLICY_CONSENT_META_KEY]); stubState($s);
$puts = stubState()['puts'];
policyConsentOnLogin($uidB, stubState()['users'][$uidB]);   // cookie still valid from the line above
check(stubState()['puts'] === $puts + 1 && policyConsentFromUser(stubState()['users'][$uidB]) !== null, 'al entrar, la aceptación del navegador pasa a la cuenta');

// Sin sesión: solo la cookie firmada de este navegador (visitantes).
$_COOKIE = [];
$html = mldsaGateHtml('/', true);
check(str_contains($html, 'id="d5PreviewPolicyFooter"'), 'visitante sin cookie: la barra se muestra');
$_COOKIE[POLICY_CONSENT_COOKIE] = mldsaSeal(['kind' => 'policy-consent-v1', 'host' => mldsaHost(), 'version' => POLICY_CONSENT_VERSION, 'receipt' => $receipt, 'acceptedAt' => time()]);
check(!str_contains(mldsaGateHtml('/', true), 'id="d5PreviewPolicyFooter"'), 'visitante que aceptó: sin barra en las recargas');
$_COOKIE[POLICY_CONSENT_COOKIE] = mldsaSeal(['kind' => 'policy-consent-v1', 'host' => mldsaHost(), 'version' => '2025.01.01-1', 'receipt' => $receipt, 'acceptedAt' => time()]);
check(str_contains(mldsaGateHtml('/', true), 'id="d5PreviewPolicyFooter"'), 'cookie de otra versión: la barra vuelve');

echo "policy consent account: $count checks passed\n";
