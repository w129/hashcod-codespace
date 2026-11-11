<?php
// Admin › Dokploy (admin-dokploy-lib.php) against a fake Dokploy that enforces the real contract: every call must use the method,
// carry every required field and no unknown field of that operation in Dokploy's own openapi.json (tests/fixtures/dokploy-openapi-contract.json).
putenv('HASHCOD_SEAL_DB=' . sys_get_temp_dir() . '/admin-dokploy-test-' . getmypid() . '.sqlite');
putenv('DOKPLOY_URL'); putenv('DOKPLOY_API_KEY'); putenv('DOKPLOY_APPS_DOMAIN');
require dirname(__DIR__, 2) . '/admin-dokploy-lib.php';
$count = 0;
function check($value, $name) { global $count; if (!$value) throw new RuntimeException('FAIL: ' . $name); $count++; }
$contract = json_decode(file_get_contents(dirname(__DIR__) . '/fixtures/dokploy-openapi-contract.json'), true);

// ---- the fake Dokploy
$fake = ['projects' => [], 'calls' => [], 'fail' => [], 'n' => 0, 'violations' => []];
$GLOBALS['dokployTransport'] = function (string $method, string $op, array $data = []) use (&$fake, $contract): array {
    $fake['calls'][] = [$op, $data];
    $spec = $contract[$op] ?? null;
    if ($spec === null) { $fake['violations'][] = "unknown operation $op"; return ['status' => 404, 'data' => []]; }
    if ($spec['method'] !== $method) $fake['violations'][] = "$op must be {$spec['method']}";
    foreach ($spec['required'] as $field) if (!array_key_exists($field, $data)) $fake['violations'][] = "$op without required $field";
    foreach (array_keys($data) as $field) if (!in_array($field, $spec['properties'], true)) $fake['violations'][] = "$op with unknown field $field";
    if (isset($fake['fail'][$op])) return ['status' => $fake['fail'][$op], 'data' => ['message' => 'internal detail that must not reach the page']];
    $find = function (string $applicationId) use (&$fake): ?array { foreach ($fake['projects'] as $pid => $p) if (isset($p['apps'][$applicationId])) return [$pid, $applicationId]; return null; };
    switch ($op) {
        case 'settings.getDokployVersion': return ['status' => 200, 'data' => ['value' => 'v0.26.0']];
        case 'project.create':
            $pid = 'prj' . ++$fake['n']; $fake['projects'][$pid] = ['name' => $data['name'], 'env' => 'env' . $fake['n'], 'apps' => []];
            return ['status' => 200, 'data' => ['project' => ['projectId' => $pid, 'name' => $data['name']], 'environment' => ['environmentId' => 'env' . $fake['n']]]];
        case 'project.one':
            if (!isset($fake['projects'][$data['projectId']])) return ['status' => 404, 'data' => []];
            return ['status' => 200, 'data' => ['projectId' => $data['projectId'], 'environments' => [['environmentId' => $fake['projects'][$data['projectId']]['env']]]]];
        case 'project.all':
            return ['status' => 200, 'data' => array_map(fn($pid, $p) => ['projectId' => $pid, 'name' => $p['name'], 'environments' => [['environmentId' => $p['env'], 'applications' => array_values($p['apps'])]]], array_keys($fake['projects']), $fake['projects'])];
        case 'application.create':
            foreach ($fake['projects'] as $pid => $p) if ($p['env'] === $data['environmentId']) { $id = 'app' . ++$fake['n'] . 'xyz'; $fake['projects'][$pid]['apps'][$id] = ['applicationId' => $id, 'name' => $data['name'], 'applicationStatus' => 'idle']; return ['status' => 200, 'data' => ['applicationId' => $id]]; }
            return ['status' => 404, 'data' => []];
        case 'application.saveBuildType': if (!in_array($data['buildType'], $contract['_enums']['buildType'], true)) $fake['violations'][] = 'buildType not in the enum';
        case 'application.saveDockerProvider': case 'application.saveGitProvider':
            $at = $find($data['applicationId']); if (!$at) return ['status' => 404, 'data' => []];
            $fake['projects'][$at[0]]['apps'][$at[1]] += array_diff_key($data, ['applicationId' => 1]); return ['status' => 200, 'data' => []];
        case 'domain.create':
            if (!in_array($data['certificateType'], $contract['_enums']['certificateType'], true)) $fake['violations'][] = 'certificateType not in the enum';
            $at = $find($data['applicationId']); if (!$at) return ['status' => 404, 'data' => []];
            $fake['projects'][$at[0]]['apps'][$at[1]]['domain'] = $data; return ['status' => 200, 'data' => []];
        case 'application.deploy': case 'application.redeploy': case 'application.start': case 'application.stop': case 'application.delete':
            $at = $find($data['applicationId']); if (!$at) return ['status' => 404, 'data' => []];
            if ($op === 'application.delete') unset($fake['projects'][$at[0]]['apps'][$at[1]]);
            else $fake['projects'][$at[0]]['apps'][$at[1]]['applicationStatus'] = $op === 'application.stop' ? 'idle' : ($op === 'application.start' ? 'done' : 'running');
            return ['status' => 200, 'data' => []];
    }
    return ['status' => 404, 'data' => []];
};
$ops = function () use (&$fake) { return array_column($fake['calls'], 0); };
$A = '10000000009'; $B = '20000000008';
$accounts = [['id' => 'a', 'email' => "dni-$A@accounts.hashcod.internal", 'createdAt' => 1790000000, 'pro' => ['plan' => 'monthly'], 'banned' => false],
    ['id' => 'b', 'email' => "dni-$B@accounts.hashcod.internal", 'createdAt' => 1790000500, 'pro' => null, 'banned' => false],
    ['id' => 'c', 'email' => 'old@example.com', 'createdAt' => 1, 'pro' => null, 'banned' => false]];

// ---- not configured: nothing is called, and the page is told what is missing
$o = dokployOverview($accounts);
check(!$o['configured'] && !$o['online'] && $o['missing'] === ['DOKPLOY_URL', 'DOKPLOY_API_KEY'] && $fake['calls'] === [], 'not configured: no call, both variables named');
check(count($o['accounts']) === 2 && $o['accounts'][0]['dniLabel'] === '1000-0000-009' && $o['accounts'][0]['pro'] === true, 'only DNI accounts are listed (the e-mail account is not)');
check(dokployAppCreate($A, 'Tienda', ['type' => 'docker', 'image' => 'nginx:1.27'])['status'] === 503 && dokployAppAction($A, 'app1xyzabc', 'deploy')['status'] === 503 && $fake['calls'] === [], 'and no action is attempted');
putenv('DOKPLOY_URL=http://dokploy.example.com'); putenv('DOKPLOY_API_KEY=k');
check(dokployUrl() === '' && !dokployConfigured(), 'an http address is refused: https only');
putenv('DOKPLOY_URL=https://dokploy.example.com/');
check(dokployUrl() === 'https://dokploy.example.com' && dokployConfigured(), 'https address accepted');
check(dokployDniFromEmail("dni-$A@accounts.hashcod.internal") === $A && dokployDniFromEmail('dni-123@accounts.hashcod.internal') === null && dokployDniFromEmail("dni-$A@evil.example") === null, 'DNI only from the internal account address');

// ---- validation: nothing invalid reaches Dokploy
$bad = [
    [['type' => 'git', 'url' => 'http://github.com/u/p.git'], 'https'], [['type' => 'git', 'url' => 'https://user:pass@github.com/u/p.git'], 'credentials'],
    [['type' => 'git', 'url' => 'https://10.0.0.5/u/p.git'], 'ip address'], [['type' => 'git', 'url' => 'https://db.internal/u/p.git'], 'internal name'],
    [['type' => 'git', 'url' => 'https://github.com/u/p.git?x=1'], 'query'], [['type' => 'git', 'url' => 'git@github.com:u/p.git'], 'ssh'],
    [['type' => 'git', 'url' => 'https://github.com/u/p.git', 'branch' => 'main; rm -rf /'], 'branch'], [['type' => 'git', 'url' => 'https://github.com/u/p.git', 'path' => '/../etc'], 'path'],
    [['type' => 'git', 'url' => 'https://github.com/u/p.git', 'buildType' => 'magic'], 'build type'], [['type' => 'docker', 'image' => 'nginx; curl evil'], 'image'],
    [['type' => 'docker', 'image' => ''], 'empty image'], [['type' => 'ftp'], 'type'], ['nope', 'not an object'],
];
foreach ($bad as [$source, $what]) check(is_string(dokployCleanSource($source)), "refused source: $what");
check(dokployCleanSource(['type' => 'git', 'url' => 'https://github.com/usuario/proyecto.git']) === ['type' => 'git', 'url' => 'https://github.com/usuario/proyecto.git', 'branch' => 'main', 'path' => '/', 'buildType' => 'nixpacks'], 'git defaults');
check(dokployCleanSource(['type' => 'docker', 'image' => 'ghcr.io/usuario/app:1.0'])['image'] === 'ghcr.io/usuario/app:1.0', 'docker image with registry and tag');
check(dokployCleanName('  Mi   Tienda ') === 'Mi Tienda' && dokployCleanName('x') === null && dokployCleanName('<script>') === null && dokploySlug('Mi Tiénda Ñu!') === 'mi-tienda-nu', 'names and slugs');
foreach ([['123', 'T', ['type' => 'docker', 'image' => 'nginx']], [$A, '<b>', ['type' => 'docker', 'image' => 'nginx']], [$A, 'Tienda', ['type' => 'docker', 'image' => 'nginx'], 70000]] as $args) check(dokployAppCreate(...$args)['ok'] === false, 'invalid create refused');
check($fake['calls'] === [], 'none of that reached Dokploy');

// ---- create from a Docker image: project, application, image, deploy
$r = dokployAppCreate($A, 'Tienda', ['type' => 'docker', 'image' => 'nginx:1.27']);
check($r['ok'] && $r['deploying'] && $r['host'] === '' && $ops() === ['project.create', 'application.create', 'application.saveDockerProvider', 'application.deploy'], 'docker: ' . implode(' → ', $ops()));
check($fake['calls'][0][1]['name'] === 'dni-1000-0000-009' && $fake['calls'][1][1]['environmentId'] === 'env1', 'the project is named after the DNI and the application goes into its environment');
$appA = $r['applicationId'];
// ---- create from Git with a domain: provider, build type, https host with Let's Encrypt
putenv('DOKPLOY_APPS_DOMAIN=apps.hashcod.example'); $fake['calls'] = [];
$r = dokployAppCreate($A, 'Mi Blog', ['type' => 'git', 'url' => 'https://github.com/usuario/blog.git', 'branch' => 'release/1', 'path' => '/web', 'buildType' => 'dockerfile'], '8080');
check($r['ok'] && $r['host'] === 'mi-blog-0009.apps.hashcod.example' && $ops() === ['project.one', 'application.create', 'application.saveGitProvider', 'application.saveBuildType', 'domain.create', 'application.deploy'], 'git: ' . implode(' → ', $ops()));
$domain = $fake['calls'][4][1];
check($domain['https'] === true && $domain['certificateType'] === 'letsencrypt' && $domain['port'] === 8080 && $domain['host'] === $r['host'], 'the domain is https with an automatic certificate on the chosen port');
check($fake['calls'][2][1]['customGitUrl'] === 'https://github.com/usuario/blog.git' && $fake['calls'][2][1]['customGitBranch'] === 'release/1' && $fake['calls'][3][1]['dockerfile'] === 'Dockerfile', 'repository, branch and build type as given');
check(count($fake['projects']) === 1, 'the second platform reuses the account\'s project');
check(dokployAppCreate($A, 'mi blog', ['type' => 'docker', 'image' => 'nginx'])['status'] === 409, 'two platforms of one account cannot share a name');
$rb = dokployAppCreate($B, 'Tienda', ['type' => 'docker', 'image' => 'nginx:1.27']);
check($rb['ok'] && count($fake['projects']) === 2 && $rb['host'] === 'tienda-0008.apps.hashcod.example', 'another account gets its own project and its own host');
$appB = $rb['applicationId'];

// ---- overview
$o = dokployOverview($accounts);
check($o['online'] && $o['version'] === 'v0.26.0' && $o['appsDomain'] === 'apps.hashcod.example', 'online, with version');
$a = array_values(array_filter($o['accounts'], fn($x) => $x['dni'] === $A))[0];
check(count($a['apps']) === 2 && $a['apps'][0]['status'] === 'running' && $a['apps'][0]['statusLabel'] === 'Desplegando' && $a['apps'][1]['source']['port'] === 8080 && $a['project']['name'] === 'dni-1000-0000-009', 'each account with its project and platforms');
check(!str_contains(json_encode($o), 'DOKPLOY_API_KEY=') && !str_contains(json_encode($o), '"k"'), 'the key is not in the answer');

// ---- actions: only on the account's own platform
$fake['calls'] = [];
check(dokployAppAction($B, $appA, 'delete')['status'] === 404 && dokployAppAction($A, $appB, 'stop')['status'] === 404 && $fake['calls'] === [], 'another account\'s platform: refused before any call');
check(dokployAppAction($A, $appA, 'explode')['ok'] === false && dokployAppAction($A, '../../x', 'stop')['ok'] === false, 'unknown action or malformed id refused');
// an application that exists in Dokploy but in ANOTHER project is not touched even if our table said so
dokployDb()->prepare('UPDATE admin_dokploy_apps SET dni = ? WHERE application_id = ?')->execute([$A, $appB]);
$fake['calls'] = [];
check(dokployAppAction($A, $appB, 'stop')['status'] === 404 && !in_array('application.stop', $ops(), true), 'the project in Dokploy is checked too: a forged row acts on nothing');
dokployDb()->prepare('UPDATE admin_dokploy_apps SET dni = ? WHERE application_id = ?')->execute([$B, $appB]);
check(dokployAppAction($A, $appA, 'stop')['ok'] && $fake['projects']['prj1']['apps'][$appA]['applicationStatus'] === 'idle', 'stop');
check(dokployAppAction($A, $appA, 'start')['ok'] && dokployAppAction($A, $appA, 'redeploy')['ok'] && $fake['projects']['prj1']['apps'][$appA]['applicationStatus'] === 'running', 'start and redeploy');
check(dokployAppAction($A, $appA, 'delete')['ok'] && !isset($fake['projects']['prj1']['apps'][$appA]) && dokployRows('SELECT 1 FROM admin_dokploy_apps WHERE application_id = ?', [$appA]) === [], 'delete removes it from Dokploy and from the register');

// ---- failures: said in the administrator's words, nothing half-made left behind, Dokploy's own text never passed on
$fake['fail'] = ['application.saveDockerProvider' => 500]; $before = count($fake['projects']['prj1']['apps']);
$r = dokployAppCreate($A, 'Rota', ['type' => 'docker', 'image' => 'nginx']);
check(!$r['ok'] && $r['status'] === 502 && str_contains($r['error'], 'guardar la imagen') && !str_contains(json_encode($r), 'internal detail'), 'a failing step is named, without Dokploy\'s raw text');
check(count($fake['projects']['prj1']['apps']) === $before && dokployRows('SELECT 1 FROM admin_dokploy_apps WHERE name = ?', ['Rota']) === [], 'the half-made application was removed');
$fake['fail'] = ['application.deploy' => 500];
$r = dokployAppCreate($A, 'Sin arranque', ['type' => 'docker', 'image' => 'nginx']);
check($r['ok'] && $r['deploying'] === false && str_contains($r['note'], 'no arrancó'), 'created but the first deployment did not start: said, the platform stays to retry');
$fake['fail'] = ['project.all' => 401];
$o = dokployOverview($accounts);
check($o['configured'] && !$o['online'] && $o['accounts'][0]['apps'] !== null && array_values(array_filter($o['accounts'], fn($x) => $x['dni'] === $A))[0]['apps'][0]['status'] === 'unknown', 'Dokploy down or key refused: offline, platforms listed without a made-up state');
check(dokployAppAction($A, $r['applicationId'], 'deploy')['status'] === 502, 'and actions say they could not connect');
$fake['fail'] = [];
// the project was deleted inside Dokploy: the next platform recreates it
unset($fake['projects']['prj3']);
$r = dokployAppCreate($B, 'Nueva', ['type' => 'docker', 'image' => 'nginx']);
check($r['ok'] && dokployRows('SELECT project_id FROM admin_dokploy_projects WHERE dni = ?', [$B])[0]['project_id'] !== 'prj3', 'a project deleted in Dokploy is created again');
// limit per account
for ($i = 0; $i < DOKPLOY_MAX_APPS; $i++) $last = dokployAppCreate($A, "Extra $i", ['type' => 'docker', 'image' => 'nginx']);
check($last['status'] === 409 && str_contains($last['error'], 'máximo'), 'at most ' . DOKPLOY_MAX_APPS . ' platforms per account');

check($fake['violations'] === [], 'every call followed Dokploy\'s own API contract: ' . implode('; ', array_unique($fake['violations'])));
@unlink((string)getenv('HASHCOD_SEAL_DB'));
echo "OK admin dokploy: $count checks\n";
