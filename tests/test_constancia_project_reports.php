<?php
/**
 * Reporting and taking down tokenized projects: /denunciar accepts project addresses, the administrator's report list
 * shows them, «Retirar» takes the project down (451 with its own page; the owner can neither republish nor delete it
 * to come back), «Restablecer» brings it back as a draft, and the project origin's own pages link to /denunciar.
 */
$tmp = sys_get_temp_dir() . '/constancia_project_reports_' . getmypid();
mkdir($tmp, 0700, true);
putenv('HASHCOD_SEAL_DB=' . $tmp . '/db.sqlite');
putenv('HASHCOD_SEAL_DATA_DIR=' . $tmp . '/data');
putenv('HASHCOD_SEAL_DOMAIN=hashcodcodespace.dev');
putenv('HASHCOD_STATE_DATABASE_URL');   // reports in local files for the test
require __DIR__ . '/fixtures/constancia-test-db.php';
require_once __DIR__ . '/../constancia-projects.php';
require_once __DIR__ . '/../constancia-project-serve.php';
require_once __DIR__ . '/../hashcod-nodes-lib.php';
$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }
function throws(callable $fn, string $needle): bool { try { $fn(); return false; } catch (InvalidArgumentException $e) { return str_contains($e->getMessage(), $needle); } }

$pdo = constanciaDb();
$sha = fn(string $s) => hash('sha512', $s);
$insert = $pdo->prepare('INSERT INTO constancias (number,year,seq,credential_id,holder_type,holder_name,asset_name,asset_type,version,ai_use,visibility,digest,merkle_root,manifest_json,credential_json,fingerprint,tsa_reply,tsa_gen_time,anchors_json,seal_seed,template_version,ledger_hash,cod,status,created_at) VALUES (?,2026,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
foreach ([['HC-2026-000001', '<h1>web</h1>'], ['HC-2026-000002', '<h1>borrador</h1>']] as $i => [$n, $body])
    $insert->execute([$n, $i + 1, 'urn:x', 'persona_fisica', 'Ana', 'obra', 'output', '1', 'generated', 'public', $sha($body), null, null, '{}', '00', 'x', '2026-11-05T00:00:00Z', '[]', '00', 't', '00', 'x', 'vigente', time()]);
$row = function (string $n) use ($pdo) { $st = $pdo->prepare('SELECT * FROM constancias WHERE number = ?'); $st->execute([$n]); return $st->fetch(PDO::FETCH_ASSOC); };
$web = constanciaProjectCreate($pdo, 'u1', $row('HC-2026-000001'), 'mi-web-' . substr(bin2hex(random_bytes(3)), 0, 5));
$slug = $web['slug'];
constanciaProjectAddFile($pdo, $web, $row('HC-2026-000001'), 'index.html', '<h1>web</h1>');
constanciaProjectAction($pdo, $web, $row('HC-2026-000001'), 'publish');
$draft = constanciaProjectCreate($pdo, 'u1', $row('HC-2026-000002'), 'borrador-' . substr(bin2hex(random_bytes(3)), 0, 5));
$created = [];
try {
    // which project a report names
    check(constanciaProjectFindByReference($pdo, "https://$slug.p.hashcodcodespace.dev/x?y=1")['number'] === 'HC-2026-000001', 'a report names a project by its https address');
    check(constanciaProjectFindByReference($pdo, strtoupper($slug))['number'] === 'HC-2026-000001', 'or by its bare name');
    check(constanciaProjectFindByReference($pdo, $draft['slug']) === null && constanciaProjectFindByReference($pdo, "$slug.p.evil.example") === null, 'drafts and foreign domains are not reportable projects');

    // the public report
    $bad = hnodesReport(['server' => $draft['slug'] . '.p.hashcodcodespace.dev', 'reason' => 'phishing', 'details' => 'Pide contraseñas de bancos']);
    check(!$bad['ok'] && $bad['status'] === 404 && str_contains($bad['error'], 'ni ese proyecto'), 'an unpublished project cannot be reported (404 that mentions projects)');
    $sent = hnodesReport(['server' => "https://$slug.p.hashcodcodespace.dev/login", 'reason' => 'phishing', 'details' => 'Pide contraseñas de bancos', 'url' => "https://$slug.p.hashcodcodespace.dev/login"]);
    check($sent['ok'] === true && preg_match('/^r[a-z0-9]{12}$/', $sent['id']) === 1, 'a published project is reported through the same flow as servers');
    $created[] = $sent['id'];
    $stored = hnodesGet('report:' . $sent['id']);
    check(($stored['kind'] ?? '') === 'project' && $stored['project_number'] === 'HC-2026-000001' && $stored['node_id'] === '', 'stored as a project report');

    // the administrator's list and «Retirar»
    $mine = array_values(array_filter(hnodesAdminReports()['reports'], fn($r) => $r['id'] === $sent['id']))[0] ?? null;
    check($mine && $mine['server'] === null && $mine['project']['slug'] === $slug && $mine['project']['status'] === 'published' && $mine['project']['address'] === "https://$slug.p.hashcodcodespace.dev", 'the administrator sees the reported project and its address');
    $out = hnodesAdminReportAction($sent['id'], 'suspend', 'suplanta a un banco');
    $web = constanciaProjectGet($pdo, 'HC-2026-000001');
    check($out['ok'] && $web['status'] === 'taken_down' && str_contains((string)$web['takedown_reason'], 'Suplantación') && str_contains((string)$web['takedown_reason'], 'suplanta a un banco'), '«Retirar» takes the project down with the reason');
    check(hnodesGet('report:' . $sent['id'])['status'] === 'actioned', 'and closes the report');
    $r = constanciaProjectResolve($pdo, $slug, 'GET', '/');
    check($r['status'] === 451 && str_contains($r['body'], 'Retirado por el administrador') && $r['headers']['Hashcod-Constancia'] === 'HC-2026-000001', 'a taken-down project answers 451 with its own page');
    check(constanciaProjectResolve($pdo, $slug, 'GET', '/index.html')['status'] === 451, 'every file of it, too');
    check(constanciaProjectOut($pdo, $web, $row('HC-2026-000001'))['takedownReason'] !== null, 'the owner sees the reason in the panel');
    foreach (['publish', 'unpublish', 'delete'] as $action)
        check(throws(fn() => constanciaProjectAction($pdo, $web, $row('HC-2026-000001'), $action), 'retiró este proyecto'), "the owner cannot $action a taken-down project");
    check(constanciaProjectPublic($pdo, 'HC-2026-000001', 'vigente') === null, 'the verification page no longer shows it');

    // «Restablecer»
    check(hnodesAdminReportAction($sent['id'], 'restore', '')['ok'] && constanciaProjectGet($pdo, 'HC-2026-000001')['status'] === 'draft', '«Restablecer» brings it back as a draft');
    check(!hnodesAdminReportAction($sent['id'], 'restore', '')['ok'], 'restoring twice is refused');
    constanciaProjectAction($pdo, constanciaProjectGet($pdo, 'HC-2026-000001'), $row('HC-2026-000001'), 'publish');
    check(constanciaProjectResolve($pdo, $slug, 'GET', '/')['status'] === 200, 'and the owner can publish it again');

    // «Denunciar» on the project origin's own pages and in a header
    $r = constanciaProjectResolve($pdo, $slug, 'GET', '/no-existe');
    check(str_contains($r['body'], 'href="https://hashcodcodespace.dev/denunciar?p=' . $slug . '">Denunciar</a>'), 'the own pages link to /denunciar with the project prefilled');
    check(constanciaProjectResolve($pdo, $slug, 'GET', '/')['headers']['Hashcod-Report'] === "https://hashcodcodespace.dev/denunciar?p=$slug", 'every file carries a Hashcod-Report header');

    // the report page prefills the project
    $page = shell_exec(escapeshellarg(PHP_BINARY) . ' -r ' . escapeshellarg('$_GET = ["p" => $argv[1]]; require "hashcod-nodes-install.php"; hniReportPage();') . ' ' . escapeshellarg($slug) . ' 2>/dev/null');
    check(is_string($page) && str_contains($page, 'value="' . $slug . '.p.hashcodcodespace.dev"') && str_contains($page, 'Denunciar un servidor o proyecto'), '/denunciar?p= prefills the project address');
    $page = shell_exec(escapeshellarg(PHP_BINARY) . ' -r ' . escapeshellarg('$_GET = ["p" => "<script>"]; require "hashcod-nodes-install.php"; hniReportPage();') . ' 2>/dev/null');
    check(is_string($page) && !str_contains($page, '<script>"') && str_contains($page, 'value=""'), 'an invalid ?p= is ignored');
} finally {
    foreach ($created as $id) hnodesDel('report:' . $id);
    exec('rm -rf ' . escapeshellarg($tmp));
}
echo $failed ? "\n$failed FAILED\n" : "\nAll passed\n";
exit($failed ? 1 : 0);
