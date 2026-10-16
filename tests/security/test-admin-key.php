<?php
// Administrator key entry: configuration sources, normalization, constant-time comparison and the per-IP lockout.
require dirname(__DIR__, 2) . '/admin-device.php';
$count = 0;
function check($value, $name) { global $count; if (!$value) throw new RuntimeException('FAIL: ' . $name); $count++; }
// a made-up key shaped like the real one (long base64); never the real administrator key
$key = base64_encode(random_bytes(3000));
$wrapped = chunk_split($key, 76, "\n");   // a key pasted with line breaks must still match

putenv('HASHCOD_ADMIN_KEY_SHA256'); putenv('DILITHIUM5_ADMIN_SIGNATURE');
check(!adminKeyAvailable(), 'no key configured -> entry unavailable');
check(!adminKeyCheck($key), 'nothing configured: every key refused');

putenv('HASHCOD_ADMIN_KEY_SHA256=' . hash('sha256', $key));
check(adminKeyAvailable(), 'hash configured -> available');
check(adminKeyCheck($key), 'the right key is accepted');
check(adminKeyCheck($wrapped) && adminKeyCheck("  $key \r\n"), 'whitespace and line breaks are ignored');
check(!adminKeyCheck(substr($key, 0, -1) . 'x') && !adminKeyCheck($key . 'x'), 'a changed key is refused');
check(!adminKeyCheck('') && !adminKeyCheck('short') && !adminKeyCheck(str_repeat('a', 23)), 'empty and short input refused');
putenv('HASHCOD_ADMIN_KEY_SHA256=' . strtoupper(hash('sha256', $key)));
check(adminKeyCheck($key), 'uppercase hex hash accepted');
putenv('HASHCOD_ADMIN_KEY_SHA256=not-a-hash');
check(!adminKeyAvailable(), 'malformed hash is ignored (fail closed)');

putenv('HASHCOD_ADMIN_KEY_SHA256');
putenv('DILITHIUM5_ADMIN_SIGNATURE=' . $key);
check(adminKeyAvailable() && adminKeyCheck($wrapped), 'legacy DILITHIUM5_ADMIN_SIGNATURE still works');
putenv('DILITHIUM5_ADMIN_SIGNATURE=weak');
check(!adminKeyAvailable(), 'a too-short legacy value never opens the door');

// lockout: 5 misses in 15 minutes
@mkdir(__DIR__ . '/../../data_storage/security', 0700, true);
$ip = '198.51.100.' . random_int(1, 250); adminKeyRecord($ip, true);
for ($i = 0; $i < 4; $i++) adminKeyRecord($ip, false);
check(!adminKeyLocked($ip), 'four misses do not lock');
adminKeyRecord($ip, false); check(adminKeyLocked($ip), 'five misses lock key entry');
adminKeyRecord($ip, true); check(!adminKeyLocked($ip), 'a success clears the counter');

// the route is an entrance proof (reachable before a platform period) and has its own rate bucket
$router = (string)file_get_contents(dirname(__DIR__, 2) . '/router.php');
check(str_contains($router, "'/api/admin-device/key'"), 'key route exempt from the platform-period gate');
$sec = (string)file_get_contents(dirname(__DIR__, 2) . '/security.php');
check(str_contains($sec, "\$adminRoute === 'key'"), 'key route has its own rate-limit bucket');
echo "PASS: $count checks\n";
