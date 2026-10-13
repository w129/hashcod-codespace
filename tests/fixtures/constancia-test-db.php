<?php
// Run the constancia suites against PostgreSQL instead of SQLite:  CONSTANCIA_TEST_PG=postgres://user:pass@127.0.0.1:5432/db php tests/test_constancia.php
// The target database is WIPED (schema public is dropped and recreated): point it at a throwaway database only.
$pgUrl = getenv('CONSTANCIA_TEST_PG');
if (is_string($pgUrl) && $pgUrl !== '') {
    $p = parse_url($pgUrl);
    $pdo = new PDO('pgsql:host=' . $p['host'] . ';port=' . ($p['port'] ?? 5432) . ';dbname=' . ltrim($p['path'], '/'), rawurldecode($p['user'] ?? ''), rawurldecode($p['pass'] ?? ''), [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    $pdo->exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    putenv('HASHCOD_SEAL_DATABASE_URL=' . $pgUrl);
}
