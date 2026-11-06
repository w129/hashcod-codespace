<?php
/** Time-stamp authorities are reached over HTTPS only: defaults are https, configured http:// values are upgraded. */
putenv('HASHCOD_SEAL_DB=' . sys_get_temp_dir() . '/constancia_tsa_https_' . getmypid() . '.sqlite');
require_once __DIR__ . '/../constancia-lib.php';
$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }
putenv('HASHCOD_TSA_URL'); putenv('HASHCOD_TSA2_URL');
check(constanciaTsaUrl() === 'https://timestamp.sectigo.com' && constanciaTsa2Url() === 'https://rfc3161.ai.moda', 'defaults are HTTPS (Sectigo, and DigiCert tokens through ai.moda)');
check(constanciaTsaHttps('http://timestamp.digicert.com') === 'https://rfc3161.ai.moda', 'DigiCert over http becomes its HTTPS relay');
check(constanciaTsaHttps('http://timestamp.sectigo.com') === 'https://timestamp.sectigo.com' && constanciaTsaHttps('HTTP://tsa.example/x') === 'https://tsa.example/x', 'any other http:// is upgraded to https://');
check(constanciaTsaHttps('https://tsa.example/x') === 'https://tsa.example/x', 'https is kept');
check(constanciaTsaHttps('http://127.0.0.1:9/') === 'https://127.0.0.1:9/' && constanciaTsaHttps('http://localhost/') === 'https://localhost/', 'no exception for the local machine either');
check(constanciaTsaHttps('off') === '' && constanciaTsaHttps('') === '' && constanciaTsaHttps('ftp://x') === '', 'off / empty / other schemes disable it');
putenv('HASHCOD_TSA_URL=http://timestamp.digicert.com'); putenv('HASHCOD_TSA2_URL=http://timestamp.sectigo.com');
check(constanciaTsaUrl() === 'https://rfc3161.ai.moda' && constanciaTsa2Url() === 'https://timestamp.sectigo.com', 'old http values in Railway are upgraded automatically');
@unlink(sys_get_temp_dir() . '/constancia_tsa_https_' . getmypid() . '.sqlite');
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
