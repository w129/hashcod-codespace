<?php
declare(strict_types=1);
// Execute the exact production helper with isolated transport/cache fixtures; no real credentials.
$root = dirname(__DIR__, 2);
$temp = sys_get_temp_dir() . '/hashcod-pro-lookup-' . bin2hex(random_bytes(6));
mkdir($temp, 0700);
copy($root . '/account-pro-lib.php', $temp . '/account-pro-lib.php');
file_put_contents($temp . '/platform-auth-lib.php', <<<'STUB'
<?php
function hashcodAuthAdminKey(): string { return $GLOBALS['adminKey']; }
function hashcodAuthConfig(): array { return ['url' => 'https://fixture.invalid']; }
function l8CacheGet(string $key) { return $GLOBALS['cache']; }
function l8CacheSet(string $key, array $value, int $ttl): void { $GLOBALS['writes'][] = $value; }
function hashcodAuthAdmin(string $method, string $path, ?array $body = null, int $timeout = 5): array { $GLOBALS['reads']++; return $GLOBALS['response']; }
STUB);
try {
    require $temp . '/account-pro-lib.php';
    $uid = '12345678-1234-4234-8234-123456789abc';
    $adminKey = 'fixture'; $cache = null; $writes = []; $reads = 0;
    $check = static function(bool $ok, string $label): void { if (!$ok) throw new RuntimeException($label); };
    foreach ([0, 401, 403, 429, 503] as $status) {
        $response = ['status' => $status, 'data' => null];
        $check(accountProLookup($uid) === ['verified' => false, 'until' => null], 'Unavailable service must be unknown, not a cancellation');
        $check(accountProEnds($uid) === null, 'Authorization wrapper must still fail closed');
    }
    $check($writes === [], 'Failures must not poison the grant cache');
    $response = ['status' => 200, 'data' => ['id' => $uid, 'app_metadata' => ['hashcod_pro' => ['until' => time()+3600]]]];
    $check(accountProLookup($uid)['until'] > time(), 'Confirmed grant must be returned');
    $response = ['status' => 200, 'data' => ['id' => $uid, 'user_metadata' => ['hashcod_pro' => ['until' => time()+3600]]]];
    $check(accountProLookup($uid) === ['verified' => true, 'until' => null], 'User metadata cannot grant Pro');
    $response = ['status' => 200, 'data' => ['id' => $uid, 'app_metadata' => ['hashcod_pro' => ['until' => time()-1]]]];
    $check(accountProLookup($uid)['until'] === null, 'Expired grant must not activate Pro');
    $response = ['status' => 404, 'data' => null];
    $check(accountProLookup($uid) === ['verified' => true, 'until' => null], 'Deleted account must not keep its grant');
    $response = ['status' => 200, 'data' => ['id' => 'different-account']];
    $check(!accountProLookup($uid)['verified'], 'Mismatched account must not become a valid snapshot');
    $cache = ['until' => time()+600]; $before = $reads;
    $check(accountProLookup($uid)['until'] > time() && $reads === $before, 'Valid cache should avoid another query');
    $cache = ['until' => 0];
    $check(accountProLookup($uid) === ['verified' => true, 'until' => null], 'Confirmed absent cached grant stays free');
    $response = ['status'=>200,'data'=>['id'=>$uid,'app_metadata'=>['hashcod_pro'=>['until'=>time()+600]]]]; $before=$reads;
    $check(accountProLookup($uid,true)['until']>time() && $reads===$before+1, 'Potential downgrade must bypass a stale negative cache');
    $adminKey = ''; $cache = null;
    $check(accountProLookup($uid) === ['verified' => true, 'until' => null], 'Optional unconfigured admin grants must not break normal free entry');
    echo "PASS account Pro lookup: known/unknown distinction, cache, identity, expiry, fail-closed wrapper and app_metadata-only grants.\n";
} finally { unlink($temp . '/platform-auth-lib.php'); unlink($temp . '/account-pro-lib.php'); rmdir($temp); }
