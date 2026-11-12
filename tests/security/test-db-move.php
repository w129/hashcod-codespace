<?php
// scripts/db-move.php against a REAL PostgreSQL: the platform's own code fills an «old» database (ledger chain, requests, Dokploy
// register, search vectors, a serial table), then everything moves to a «new» one in a private schema, as on Supabase.
//   DB_MOVE_TEST_PG=postgres://postgres@127.0.0.1:55432 php tests/security/test-db-move.php
// Needs a disposable server where it may create and drop the databases dbmove_old and dbmove_new, and the roles anon/authenticated.
$base = rtrim((string)getenv('DB_MOVE_TEST_PG'), '/');
if ($base === '') { echo "SKIP db move: set DB_MOVE_TEST_PG to a disposable PostgreSQL server\n"; exit(0); }
$root = dirname(__DIR__, 2);
$count = 0;
function check($value, $name) { global $count; if (!$value) throw new RuntimeException('FAIL: ' . $name); $count++; }
$admin = new PDO('pgsql:host=' . parse_url($base, PHP_URL_HOST) . ';port=' . (parse_url($base, PHP_URL_PORT) ?: 5432) . ';dbname=postgres', parse_url($base, PHP_URL_USER) ?: 'postgres', parse_url($base, PHP_URL_PASS) ?: '', [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
foreach (['dbmove_old', 'dbmove_new'] as $db) { $admin->exec("DROP DATABASE IF EXISTS $db WITH (FORCE)"); $admin->exec("CREATE DATABASE $db"); }
foreach (['anon', 'authenticated'] as $role) if (!$admin->query("SELECT 1 FROM pg_roles WHERE rolname = '$role'")->fetchColumn()) $admin->exec("CREATE ROLE $role NOLOGIN");
$old = "$base/dbmove_old"; $new = "$base/dbmove_new?schema=hashcod_private";
$php = function (string $code, array $env) use ($root): string {
    $p = proc_open([PHP_BINARY, '-r', $code], [['file', '/dev/null', 'r'], ['pipe', 'w'], ['pipe', 'w']], $pipes, $root, $env + ['PATH' => getenv('PATH'), 'HOME' => sys_get_temp_dir()]);
    $out = stream_get_contents($pipes[1]) . stream_get_contents($pipes[2]); proc_close($p); return $out;
};
$move = function (array $args) use ($root): array {
    $p = proc_open(array_merge([PHP_BINARY, 'scripts/db-move.php'], $args), [['file', '/dev/null', 'r'], ['pipe', 'w'], ['pipe', 'w']], $pipes, $root, ['PATH' => getenv('PATH'), 'HOME' => sys_get_temp_dir()]);
    $out = stream_get_contents($pipes[1]) . stream_get_contents($pipes[2]); return [proc_close($p), $out];
};

// 1. the platform's own code fills the old database
$seed = <<<'PHP'
require 'constancia-lib.php'; require 'admin-dokploy-lib.php';
$pdo = constanciaDb();
if (constanciaIsPg($pdo)) { $pdo->exec('BEGIN'); $pdo->exec('SELECT pg_advisory_xact_lock(' . CONSTANCIA_PG_LOCK . ')'); } else $pdo->exec('BEGIN IMMEDIATE');
for ($i = 1; $i <= 25; $i++) constanciaLedgerAppend($pdo, ['type' => 'issue', 'number' => sprintf('HC-2026-%06d', $i), 'digest' => hash('sha256', "obra $i"), 'at' => 1790000000 + $i]);
$pdo->exec('COMMIT');
dokployDb()->prepare('INSERT INTO admin_dokploy_projects (dni, project_id, environment_id, created_at) VALUES (?, ?, ?, ?)')->execute(['10000000009', 'prj1', 'env1', 1790000000]);
dokployDb()->prepare('INSERT INTO admin_dokploy_apps (application_id, dni, name, source, host, created_at) VALUES (?, ?, ?, ?, ?, ?)')->execute(['app1xyz', '10000000009', 'Tienda «ñ»', '{"type":"docker"}', '', 1790000001]);
$pdo->exec('CREATE TABLE IF NOT EXISTS admin_search_vectors (id TEXT PRIMARY KEY, hash TEXT NOT NULL, vec TEXT NOT NULL, updated_at BIGINT NOT NULL)');
$pdo->prepare('INSERT INTO admin_search_vectors VALUES (?, ?, ?, ?)')->execute(['ai:a1', 'h', str_repeat('QUJD', 100), 1790000002]);
$pdo->exec(constanciaIsPg($pdo) ? 'CREATE TABLE IF NOT EXISTS app_events (id BIGSERIAL PRIMARY KEY, what TEXT NOT NULL, extra TEXT)' : 'CREATE TABLE IF NOT EXISTS app_events (id INTEGER PRIMARY KEY AUTOINCREMENT, what TEXT NOT NULL, extra TEXT)');
for ($i = 0; $i < 7; $i++) $pdo->prepare('INSERT INTO app_events (what, extra) VALUES (?, ?)')->execute(["evento $i", $i % 2 ? null : 'x']);
echo 'seeded ', (int)$pdo->query('SELECT COUNT(*) FROM ledger')->fetchColumn(), ' ledger rows, chain ', constanciaLedgerCheck($pdo) === null ? 'ok' : 'BROKEN';
PHP;
$out = $php($seed, ['HASHCOD_SEAL_DATABASE_URL' => $old]);
check(str_contains($out, 'seeded 25 ledger rows, chain ok'), 'the old database is filled by the platform\'s own code: ' . $out);
$oldPdo = new PDO('pgsql:host=127.0.0.1;port=' . parse_url($base, PHP_URL_PORT) . ';dbname=dbmove_old', 'postgres', '', [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$before = (string)$oldPdo->query("SELECT md5(string_agg(entry_hash, ',' ORDER BY seq)) FROM ledger")->fetchColumn();
// binary data, as another app (Prisma) keeps it in the same database: a PNG and every byte value, in a quoted CamelCase table
$png = "\x89PNG\r\n\x1a\n" . implode('', array_map('chr', range(0, 255))) . "\xff\xfe\x00";
$oldPdo->exec('CREATE TABLE "File" (id TEXT PRIMARY KEY, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT now(), data BYTEA, "isPublic" BOOLEAN NOT NULL DEFAULT false)');
$ins = $oldPdo->prepare('INSERT INTO "File" (id, data, "isPublic") VALUES (?, ?, ?)');
foreach (['f1' => $png, 'f2' => null, 'f3' => ''] as $id => $bytes) { $ins->bindValue(1, $id); $ins->bindValue(2, $bytes, $bytes === null ? PDO::PARAM_NULL : PDO::PARAM_LOB); $ins->bindValue(3, $id === 'f1', PDO::PARAM_BOOL); $ins->execute(); }

// 1b. three instances start at once (replicas, deploy overlap): exactly one copies, the others WAIT and then use the new database
$admin->exec('DROP DATABASE IF EXISTS dbmove_race WITH (FORCE)'); $admin->exec('CREATE DATABASE dbmove_race');
$race = [];
for ($i = 0; $i < 3; $i++) $race[] = proc_open([PHP_BINARY, 'scripts/db-move.php', '--from', $old, '--to', "$base/dbmove_race?schema=hashcod_private"], [['file', '/dev/null', 'r'], ['pipe', 'w'], ['pipe', 'w']], $racePipes[$i], $root, ['PATH' => getenv('PATH'), 'HOME' => sys_get_temp_dir()]);
$raceOut = []; $raceCodes = [];
foreach ($race as $i => $p) { $raceOut[] = stream_get_contents($racePipes[$i][1]) . stream_get_contents($racePipes[$i][2]); $raceCodes[] = proc_close($p); }
$joined = implode("\n", $raceOut);
check($raceCodes === [0, 0, 0], 'all three instances end well (none falls back to the old database): ' . json_encode($raceCodes) . ' ' . $joined);
check(substr_count($joined, 'MOVIDA:') === 1 && substr_count($joined, 'ya movida') === 2, 'exactly one copied, the other two waited and use the new one: ' . $joined);
$racePdo = new PDO('pgsql:host=127.0.0.1;port=' . parse_url($base, PHP_URL_PORT) . ';dbname=dbmove_race', 'postgres', '', [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
check((int)$racePdo->query('SELECT COUNT(*) FROM hashcod_private.ledger')->fetchColumn() === 25, 'and the data is there once (no duplicates)');
$racePdo = null; $admin->exec('DROP DATABASE IF EXISTS dbmove_race WITH (FORCE)');

// 2. dry run: counts, nothing copied
[$code, $out] = $move(['--from', $old, '--to', $new, '--dry-run']);
check($code === 0 && str_contains($out, 'prueba') && str_contains($out, 'ledger=25') && str_contains($out, 'app_events=7'), 'dry run counts every table: ' . $out);
check(!str_contains($out, 'postgres://') && !str_contains($out, '@127.0.0.1'), 'no URL or credentials printed');

// 3. the move
[$code, $out] = $move(['--from', $old, '--to', $new]);
check($code === 0 && str_contains($out, 'MOVIDA') && str_contains($out, 'cadena del libro intacta'), 'moved and verified: ' . $out);
$newPdo = new PDO('pgsql:host=127.0.0.1;port=' . parse_url($base, PHP_URL_PORT) . ';dbname=dbmove_new', 'postgres', '', [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
check((int)$newPdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public'")->fetchColumn() === 0, 'nothing in «public» (Supabase\'s REST API publishes it)');
$newPdo->exec('SET search_path TO hashcod_private');
check((string)$newPdo->query("SELECT md5(string_agg(entry_hash, ',' ORDER BY seq)) FROM ledger")->fetchColumn() === $before, 'the ledger is identical, position by position');
check($newPdo->query("SELECT name FROM admin_dokploy_apps")->fetchColumn() === 'Tienda «ñ»', 'text kept exactly (accents and quotes)');
$f = $newPdo->query('SELECT id, encode(data, \'hex\') AS hex, "isPublic" FROM "File" ORDER BY id')->fetchAll(PDO::FETCH_ASSOC);
check(count($f) === 3 && $f[0]['hex'] === bin2hex($png) && $f[1]['hex'] === null && $f[2]['hex'] === '' && $f[0]['isPublic'] === true && $f[1]['isPublic'] === false, 'binary data (a PNG, every byte value, NULL, empty) and booleans kept byte for byte: ' . json_encode($f));
check((int)$newPdo->query('SELECT COUNT(*) FROM app_events WHERE extra IS NULL')->fetchColumn() === 3, 'NULLs kept');
check($newPdo->query("SELECT has_schema_privilege('anon', 'hashcod_private', 'USAGE')")->fetchColumn() === false
    && $newPdo->query("SELECT has_schema_privilege('authenticated', 'hashcod_private', 'USAGE')")->fetchColumn() === false, 'Supabase\'s API roles cannot even enter the private schema');
check((int)$oldPdo->query('SELECT COUNT(*) FROM ledger')->fetchColumn() === 25, 'the source was not touched');

// 4. the platform works on the new database: serial counters continue, the ledger keeps growing, append-only still enforced
$after = <<<'PHP'
require 'constancia-lib.php';
$pdo = constanciaDb();
$pdo->exec("INSERT INTO app_events (what) VALUES ('después')");
$id = (int)$pdo->query("SELECT id FROM app_events WHERE what = 'después'")->fetchColumn();
$pdo->exec('BEGIN'); $pdo->exec('SELECT pg_advisory_xact_lock(' . CONSTANCIA_PG_LOCK . ')');
constanciaLedgerAppend($pdo, ['type' => 'issue', 'number' => 'HC-2026-000026', 'digest' => hash('sha256', 'obra 26'), 'at' => 1790000099]);
$pdo->exec('COMMIT');
$blocked = false; try { $pdo->exec('DELETE FROM ledger WHERE seq = 1'); } catch (Throwable $e) { $blocked = true; }
echo json_encode(['id' => $id, 'ledger' => (int)$pdo->query('SELECT COUNT(*) FROM ledger')->fetchColumn(), 'chain' => constanciaLedgerCheck($pdo) === null, 'deleteBlocked' => $blocked]);
PHP;
$r = json_decode(trim(strrchr("\n" . $php($after, ['HASHCOD_SEAL_DATABASE_URL' => $new]), "\n")), true);
check(is_array($r) && $r['id'] === 8, 'serial counters continue after the copied ids: ' . json_encode($r));
check($r['ledger'] === 26 && $r['chain'] === true, 'the ledger keeps growing on the new database with an intact chain');
check($r['deleteBlocked'] === true, 'the ledger is still append-only');

// 4b. verify after the switch: quiet old database → verified; a late row in the old one → warned
$verify = function () use ($root, $old, $new): string { $p = proc_open([PHP_BINARY, 'scripts/db-move.php', '--from-env', '--verify'], [['file', '/dev/null', 'r'], ['pipe', 'w'], ['pipe', 'w']], $pipes, $root,
    ['PATH' => getenv('PATH'), 'HOME' => sys_get_temp_dir(), 'HASHCOD_DB_MOVE_FROM' => $old, 'HASHCOD_SEAL_DATABASE_URL' => $new]); $o = stream_get_contents($pipes[1]) . stream_get_contents($pipes[2]); proc_close($p); return $o; };
check(str_contains($verify(), 'verificado'), 'nothing reached the old database after the move');
$oldPdo->exec("INSERT INTO app_events (what) VALUES ('tarde')");
check(str_contains($out = $verify(), 'AVISO') && str_contains($out, 'app_events +1'), 'a late write to the old database is reported: ' . $out);

// 5. running again is a no-op; a target with other data is refused; a broken source is refused
[$code, $out] = $move(['--from', $old, '--to', $new]);
check($code === 0 && str_contains($out, 'ya movida'), 'running again does nothing: ' . $out);
$admin->exec('DROP DATABASE IF EXISTS dbmove_other WITH (FORCE)'); $admin->exec('CREATE DATABASE dbmove_other');
$other = new PDO('pgsql:host=127.0.0.1;port=' . parse_url($base, PHP_URL_PORT) . ';dbname=dbmove_other', 'postgres', '', [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$other->exec('CREATE SCHEMA hashcod_private; CREATE TABLE hashcod_private.app_events (id BIGSERIAL PRIMARY KEY, what TEXT NOT NULL, extra TEXT); INSERT INTO hashcod_private.app_events (what) VALUES (\'ajeno\')');
[$code, $out] = $move(['--from', $old, '--to', "$base/dbmove_other?schema=hashcod_private"]);
check($code === 3 && str_contains($out, 'ya tiene datos en app_events'), 'a target with other data is refused, nothing mixed: ' . $out);
check((int)$other->query('SELECT COUNT(*) FROM hashcod_private.app_events')->fetchColumn() === 1 && (int)$other->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'hashcod_private' AND table_name = 'ledger'")->fetchColumn() === 1
    && (int)$other->query('SELECT COUNT(*) FROM hashcod_private.ledger')->fetchColumn() === 0, 'and left without copied rows');
$oldPdo->exec('ALTER TABLE ledger DISABLE TRIGGER USER'); $oldPdo->exec("UPDATE ledger SET entry_hash = repeat('0', 64) WHERE seq = 3"); $oldPdo->exec('ALTER TABLE ledger ENABLE TRIGGER USER');
$admin->exec('DROP DATABASE IF EXISTS dbmove_new WITH (FORCE)'); $admin->exec('CREATE DATABASE dbmove_new');
[$code, $out] = $move(['--from', $old, '--to', $new]);
check($code === 1 && str_contains($out, 'cadena de hashes'), 'a broken source ledger is not moved: ' . $out);
// 6. SQLite source (a platform that never used PostgreSQL): binary ledger columns become the PostgreSQL text form
$sqlite = sys_get_temp_dir() . '/dbmove-' . getmypid() . '.sqlite';
$out = $php($seed, ['HASHCOD_SEAL_DB' => $sqlite]);
check(str_contains($out, 'seeded 25'), 'a SQLite database filled by the platform: ' . $out);
$admin->exec('DROP DATABASE IF EXISTS dbmove_new WITH (FORCE)'); $admin->exec('CREATE DATABASE dbmove_new');
[$code, $out] = $move(['--from', $sqlite, '--to', $new]);
check($code === 0 && str_contains($out, 'MOVIDA') && str_contains($out, 'SQLite'), 'SQLite → PostgreSQL: ' . $out);
// 7. the mini network: its own schema, models in bytea (with zero bytes), JSON, an identity column and a foreign key
foreach (['mr_old', 'mr_new'] as $db) { $admin->exec("DROP DATABASE IF EXISTS $db WITH (FORCE)"); $admin->exec("CREATE DATABASE $db"); }
$mrOld = new PDO('pgsql:host=127.0.0.1;port=' . parse_url($base, PHP_URL_PORT) . ';dbname=mr_old', 'postgres', '', [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$mrOld->exec('BEGIN'); $mrOld->exec('SELECT pg_advisory_xact_lock(730815, 1)'); $mrOld->exec(file_get_contents("$root/minired-runtime/schema.sql")); $mrOld->exec('COMMIT');
$model = random_bytes(4000) . "\0\0\x01\xff" . random_bytes(100);
$ins = $mrOld->prepare("INSERT INTO hashcod_minired.active_pairs (owner_id, version, model, metadata) VALUES (?, ?, ?, ?::jsonb)");
$ins->bindValue(1, '11111111-1111-4111-8111-111111111111'); $ins->bindValue(2, str_repeat('a', 64)); $ins->bindValue(3, $model, PDO::PARAM_LOB); $ins->bindValue(4, '{"roles":["dev","ops"],"ñ":"sí"}'); $ins->execute();
$mrOld->exec("INSERT INTO hashcod_minired.predictions (id, owner_id, model_version, skills, predicted_role, roles) VALUES ('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 'v1', '[\"php\"]', 'dev', '{\"dev\":0.9}')");
for ($i = 0; $i < 4; $i++) $mrOld->exec("INSERT INTO hashcod_minired.observaciones_aprendizaje (owner_id, prediction_id, model_version, skills, rol, tipo) VALUES ('11111111-1111-4111-8111-111111111111', " . ($i === 0 ? "'22222222-2222-4222-8222-222222222222'" : 'NULL') . ", 'v1', '[]', 'dev', 'validacion')");
$mrOld->exec('DELETE FROM hashcod_minired.observaciones_aprendizaje WHERE id = 2');   // a gap in the ids must survive
$mrMove = function (array $extra) use ($root, $base): array {
    $p = proc_open(array_merge([PHP_BINARY, 'scripts/db-move.php', '--minired', '--from-env'], $extra), [['file', '/dev/null', 'r'], ['pipe', 'w'], ['pipe', 'w']], $pipes, $root,
        ['PATH' => getenv('PATH'), 'HOME' => sys_get_temp_dir(), 'HASHCOD_MINIRED_DB_MOVE_FROM' => "$base/mr_old", 'HASHCOD_MINIRED_DATABASE_URL' => "$base/mr_new"]);
    $o = stream_get_contents($pipes[1]) . stream_get_contents($pipes[2]); return [proc_close($p), $o]; };
[$code, $out] = $mrMove([]);
check($code === 0 && str_contains($out, 'MINI RED MOVIDA') && str_contains($out, 'byte a byte'), 'the mini network moves: ' . $out);
$mrNew = new PDO('pgsql:host=127.0.0.1;port=' . parse_url($base, PHP_URL_PORT) . ';dbname=mr_new', 'postgres', '', [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$got = $mrNew->query('SELECT model FROM hashcod_minired.active_pairs')->fetchColumn(); if (is_resource($got)) $got = stream_get_contents($got);
check($got === $model, 'the model is identical byte for byte (zero bytes included)');
check($mrNew->query("SELECT metadata->>'ñ' FROM hashcod_minired.active_pairs")->fetchColumn() === 'sí', 'JSON kept');
check($mrNew->query('SELECT string_agg(id::text, \',\' ORDER BY id) FROM hashcod_minired.observaciones_aprendizaje')->fetchColumn() === '1,3,4', 'learning ids kept, gap included');
$mrNew->exec("INSERT INTO hashcod_minired.observaciones_aprendizaje (owner_id, model_version, skills, rol, tipo) VALUES ('11111111-1111-4111-8111-111111111111', 'v1', '[]', 'ops', 'correccion')");
check((int)$mrNew->query("SELECT id FROM hashcod_minired.observaciones_aprendizaje WHERE rol = 'ops'")->fetchColumn() === 5, 'the identity continues after the copied ids');
check($mrNew->query("SELECT has_schema_privilege('anon', 'hashcod_minired', 'USAGE')")->fetchColumn() === false, 'Supabase\'s API roles cannot enter the mini network schema');
check(str_contains($mrMove([])[1], 'ya movida'), 'running again does nothing');
check(str_contains($mrMove(['--verify'])[1], 'verificado'), 'verify: nothing late');
foreach (['dbmove_old', 'dbmove_new', 'dbmove_other', 'mr_old', 'mr_new'] as $db) $admin->exec("DROP DATABASE IF EXISTS $db WITH (FORCE)");
@unlink($sqlite);
echo "OK db move: $count checks\n";
