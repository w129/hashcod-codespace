<?php
/**
 * El salto plataforma → runtime de mini redes va solo por HTTPS (minired-api.php miniredTlsOptions): su propio certificado como única
 * CA, peer y host verificados, clave pública fijada. Necesita el runtime arrancado (minired-runtime/serve.py) con el mismo
 * HASHCOD_MINIRED_TLS_DIR y la misma clave interna:
 *
 *   HASHCOD_MINIRED_TLS_DIR=… HASHCOD_MINIRED_INTERNAL_KEY=… php tests/test_minired_tls.php
 */
declare(strict_types=1);
require_once __DIR__ . '/../minired-client-auth.php';
require_once __DIR__ . '/../minired-api.php';

$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }
$admin = '00000000-0000-0000-0000-000000000000';
$dir = (string)getenv('HASHCOD_MINIRED_TLS_DIR');
if ($dir === '' || !is_readable("$dir/cert.pem") || !getenv('HASHCOD_MINIRED_INTERNAL_KEY')) { echo "  [SKIP] arranca el runtime y define HASHCOD_MINIRED_TLS_DIR y HASHCOD_MINIRED_INTERNAL_KEY\n"; exit(0); }

$r = miniredPrivateProxy('status', null, $admin);
check(($r['status'] ?? 0) === 200 && !empty($r['data']['ok']), 'con su certificado, la plataforma habla con el runtime por HTTPS');

// otro certificado en el lugar del suyo: la conexión no se establece (no es su CA ni su clave pública)
$other = sys_get_temp_dir() . '/minired_tls_other_' . getmypid(); mkdir($other, 0700);
exec('openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 1 -subj /CN=127.0.0.1 -addext subjectAltName=IP:127.0.0.1 -keyout '
    . escapeshellarg("$other/key.pem") . ' -out ' . escapeshellarg("$other/cert.pem") . ' 2>/dev/null');
putenv("HASHCOD_MINIRED_TLS_DIR=$other");
check((miniredPrivateProxy('status', null, $admin)['status'] ?? 0) === 0, 'con un certificado que no es el suyo, no se conecta');
putenv('HASHCOD_MINIRED_TLS_DIR=' . $other . '/no-existe');
check((miniredPrivateProxy('status', null, $admin)['status'] ?? 0) === 0, 'sin certificado no hay conexión (nunca se cae a HTTP)');
putenv("HASHCOD_MINIRED_TLS_DIR=$dir");
exec('rm -r ' . escapeshellarg($other));

$plain = @file_get_contents('http://127.0.0.1:8098/internal/minired/status', false, stream_context_create(['http' => ['timeout' => 3, 'ignore_errors' => true]]));
check($plain === false || $plain === '' || !str_contains((string)$plain, '"ok"'), 'el runtime no responde por HTTP plano');
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
