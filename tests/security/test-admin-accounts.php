<?php
// Administrator account list: newest first, only the fields an administrator needs, no password material, and the delete guard.
require dirname(__DIR__, 2) . '/admin-accounts-lib.php';
$count = 0;
function check($value, $name) { global $count; if (!$value) throw new RuntimeException('FAIL: ' . $name); $count++; }
$now = strtotime('2026-10-16 15:00:00 UTC');
$iso = fn(int $ago) => gmdate('Y-m-d\TH:i:s\Z', $now - $ago);
$id = fn(int $n) => sprintf('00000000-0000-4000-8000-%012d', $n);
$users = [
    ['id' => $id(1), 'email' => 'old@example.com', 'created_at' => $iso(30 * 86400), 'email_confirmed_at' => $iso(30 * 86400), 'app_metadata' => ['provider' => 'email'], 'encrypted_password' => '$2a$10$secret', 'user_metadata' => ['x' => 'private']],
    ['id' => $id(2), 'email' => 'new@example.com', 'created_at' => $iso(60), 'app_metadata' => ['provider' => 'github'], 'last_sign_in_at' => $iso(30)],
    ['id' => $id(3), 'email' => 'mid@example.com', 'created_at' => $iso(5 * 86400), 'banned_until' => $iso(-86400), 'app_metadata' => []],
    ['id' => $id(4), 'email' => 'gone@example.com', 'created_at' => $iso(100), 'deleted_at' => $iso(10)],
    ['id' => 'not-a-uuid', 'email' => 'bad@example.com', 'created_at' => $iso(1)],
    'garbage', null,
];
$rows = adminAccountsFromUsers($users, $now);
check(array_column($rows, 'email') === ['new@example.com', 'mid@example.com', 'old@example.com'], 'newest account first (stack order); deleted and malformed rows skipped');
check($rows[0]['provider'] === 'github' && $rows[1]['provider'] === 'email', 'provider, defaulting to e-mail');
check($rows[1]['banned'] === true && $rows[0]['banned'] === false, 'a ban in the future is shown');
check($rows[2]['confirmed'] === true && $rows[0]['confirmed'] === false, 'confirmation shown');
check($rows[0]['lastSignIn'] === $now - 30 && $rows[1]['lastSignIn'] === null, 'last sign-in');
check(array_keys($rows[0]) === ['id', 'email', 'provider', 'createdAt', 'lastSignIn', 'confirmed', 'banned', 'pro', 'addons'], 'only the intended fields');
$text = json_encode($rows);
check(!str_contains($text, 'secret') && !str_contains($text, 'encrypted') && !str_contains($text, 'private'), 'no password hash or metadata leaks');
check(adminAccountsValidId($id(7)) && !adminAccountsValidId('x') && !adminAccountsValidId(null) && !adminAccountsValidId($id(7) . 'x') && !adminAccountsValidId('ABCDEFAB-0000-4000-8000-000000000007'), 'ids must be lowercase uuids');
check(adminAccountsMaskEmail('maria@example.com') === 'm***@example.com' && adminAccountsMaskEmail('x') === 'x***', 'audit log masks the address');
check(adminAccountsDelete('nope', 'a@b.c')['status'] === 400, 'a malformed id never reaches the service');
echo "PASS: $count checks\n";
