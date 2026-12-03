<?php
declare(strict_types=1);
// Políticas de uso (platform-policies.php): el texto publicado y las reglas que aplica el código (raas-debt-lib.php) dicen lo mismo,
// la aceptación pide esta versión, y /privacy muestra cada política con su ancla, su versión y su huella.
putenv('REDIS_URL'); putenv('L8_SHARED_STATE_URL'); putenv('HASHCOD_STATE_DATABASE_URL'); putenv('HASHCOD_SEAL_DATABASE_URL');
require dirname(__DIR__) . '/raas-debt-lib.php';
require dirname(__DIR__) . '/policy-consent-lib.php';
require_once dirname(__DIR__) . '/platform-auth-lib.php';
require_once dirname(__DIR__) . '/platform-visits-lib.php';
$count = 0;
function check($value, string $name): void { global $count; if (!$value) { fwrite(STDERR, "FAIL: $name\n"); exit(1); } $count++; }

$p = hashcodPlatformPolicies();
$text = hashcodPlatformPoliciesCanonicalText();
check(POLICY_CONSENT_VERSION === $p['version'] && $p['version'] === '2026.12.03-1', 'la casilla pide aceptar esta versión de las políticas');
check(preg_match('/^[a-f0-9]{64}$/', hashcodPlatformPoliciesSha256()) === 1 && hashcodPlatformPoliciesSha256() === hash('sha256', $text), 'huella SHA-256 del texto canónico');
check(array_column($p['policies'], 'id') === ['politica-privacidad', 'politica-raas', 'politica-conservacion', 'politica-cookies'], 'las cuatro políticas, con sus anclas');

// las cifras del texto son las del código
check(str_contains($text, 'menor de US$' . number_format(RAAS_DEBT_MIN, 2)), 'mínimo US$1.00');
check(str_contains($text, 'día ' . RAAS_DEBT_DUE_DAY . ' del mes siguiente, a las 11:59 p. m., hora de República Dominicana') && RAAS_DEBT_TZ_OFFSET === -4 * 3600, 'vence el 15, 11:59 p. m. de RD');
check(str_contains($text, RAAS_DEBT_RETENTION_DAYS . ' días desde el bloqueo'), 'retención de 90 días');
check(gmdate('Y-m-d H:i', RAAS_DEBT_FROM) === '2026-12-04 00:00' && str_contains($text, '4 de diciembre de 2026 a las 00:00 (UTC)'), 'entrada en vigor igual en texto y código');
check(str_contains($text, 'ni se hace dueño de tus archivos') && str_contains($text, 'la deuda solo se paga con dinero'), 'la retención no es una cesión ni una forma de pago');
check(str_contains($text, 'no puedes descargar nada') && str_contains($text, 'pero no tus derechos sobre tus datos personales'), 'regla de descargas y derechos de datos personales');
check(str_contains($text, 'WhatsApp +1 829 472 1257') && str_contains($text, RAAS_DEBT_WHATSAPP === '18294721257' ? '+1 829 472 1257' : 'x'), 'el canal de pago es el mismo número del código');
foreach (['hashcod_auth_v1' => HASHCOD_AUTH_COOKIE, 'hashcod_policy_consent_v1' => POLICY_CONSENT_COOKIE, 'hashcod_visitor_v1' => PLATFORM_VISITS_COOKIE] as $name => $real) check($name === $real && str_contains($text, $name), "cookie $name existe y está en la política");

// /privacy de verdad
$_SERVER['HTTP_HOST'] = '127.0.0.1';
ob_start(); require dirname(__DIR__) . '/privacy.php'; $html = (string)ob_get_clean();
foreach (array_column($p['policies'], 'id') as $id) check(str_contains($html, 'id="' . $id . '"') && str_contains($html, 'href="#' . $id . '"'), "/privacy tiene #$id y su enlace");
check(str_contains($html, hashcodPlatformPoliciesSha256()) && str_contains($html, '2026.12.03-1'), '/privacy muestra versión y huella de las políticas');
check(str_contains($html, 'id="condiciones-registro"') && str_contains($html, 'id="data-processing-license"'), 'contrato de registro y DPA siguen en la página');
check(preg_match('/<script(?![^>]*\bsrc=)/i', $html) === 0, 'sin scripts en línea en la página de políticas (CSP estricta)');

echo "platform policies: $count checks passed\n";
