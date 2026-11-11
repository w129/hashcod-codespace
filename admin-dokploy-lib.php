<?php
declare(strict_types=1);

/**
 * Admin › Dokploy: build and launch the platforms of the users, one Dokploy project per DNI account.
 *
 * Dokploy (github.com/Dokploy/dokploy, Apache-2.0) is a self-hosted deployment platform: it needs its own server with Docker, so
 * it does NOT run inside this application. This library is the administrator's control of an existing Dokploy instance through
 * its own API (the operations and field names below come from the openapi.json of that repository):
 *
 *   project.create / project.all / project.one        one project per account, named «dni-XXXX-XXXX-XXX»
 *   application.create (needs the project's environmentId)
 *   application.saveGitProvider + saveBuildType        a public https Git repository, or
 *   application.saveDockerProvider                     a public Docker image
 *   domain.create                                      <name>-<dni tail>.<DOKPLOY_APPS_DOMAIN>, https with Let's Encrypt
 *   application.deploy / redeploy / stop / start / delete
 *
 * Config (Railway variables; the key never reaches the browser):
 *   DOKPLOY_URL          https://… of the Dokploy instance (https only, no redirects followed)
 *   DOKPLOY_API_KEY      Settings › API Keys in Dokploy; sent as the x-api-key header
 *   DOKPLOY_APPS_DOMAIN  optional: a domain whose wildcard (*.domain) points at the Dokploy server; each platform gets a host on it
 *
 * Which account owns which project and which platform is kept in the constancias database (shared by every replica), and every
 * action on a platform first checks that it belongs to that account's project: a stale or forged id touches nothing else in Dokploy.
 * Everything here is behind adminRequire(); deleting a platform also needs the per-action passkey proof when dual entry is armed.
 */

require_once __DIR__ . '/constancia-lib.php';

const DOKPLOY_BUILD_TYPES = ['nixpacks' => 'Nixpacks (automático)', 'dockerfile' => 'Dockerfile', 'railpack' => 'Railpack', 'static' => 'Sitio estático', 'heroku_buildpacks' => 'Buildpacks (Heroku)', 'paketo_buildpacks' => 'Buildpacks (Paketo)'];
const DOKPLOY_STATUS = ['idle' => 'Sin desplegar', 'running' => 'Desplegando', 'done' => 'En línea', 'error' => 'Con error', 'unknown' => 'Sin conexión con Dokploy'];
const DOKPLOY_MAX_APPS = 8;   // platforms per account

// ---------------------------------------------------------------- configuration and transport

function dokployUrl(): string {
    $url = rtrim(trim((string)getenv('DOKPLOY_URL')), '/');
    return preg_match('#^https://[a-z0-9.-]+(:\d{1,5})?$#i', $url) ? $url : '';
}
function dokployKey(): string { return trim((string)getenv('DOKPLOY_API_KEY')); }
function dokployAppsDomain(): string {
    $d = strtolower(trim((string)getenv('DOKPLOY_APPS_DOMAIN')));
    return preg_match('/^(?=.{4,190}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/', $d) ? $d : '';
}
function dokployConfigured(): bool { return dokployUrl() !== '' && dokployKey() !== ''; }

/**
 * One call to the Dokploy API: GET with query parameters or POST with a JSON body. https only, no redirects, bounded time and size.
 * Returns ['status' => int (0 = unreachable), 'data' => decoded JSON or []].
 */
function dokployHttp(string $method, string $op, array $data = []): array {
    $base = dokployUrl();
    if ($base === '' || dokployKey() === '') return ['status' => 0, 'data' => []];
    $url = $base . '/api/' . $op . ($method === 'GET' && $data ? '?' . http_build_query($data) : '');
    $headers = ['Accept: application/json', 'x-api-key: ' . dokployKey()];
    if ($method !== 'GET') $headers[] = 'Content-Type: application/json';
    $ch = curl_init($url);
    curl_setopt_array($ch, [CURLOPT_CUSTOMREQUEST => $method, CURLOPT_HTTPHEADER => $headers, CURLOPT_RETURNTRANSFER => true, CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
        CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTPS, CURLOPT_FOLLOWLOCATION => false, CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_TIMEOUT => 25, CURLOPT_MAXFILESIZE => 4194304,
        CURLOPT_SSL_VERIFYPEER => true, CURLOPT_SSL_VERIFYHOST => 2]);
    if ($method !== 'GET') curl_setopt($ch, CURLOPT_POSTFIELDS, (string)json_encode((object)$data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    $out = curl_exec($ch);
    $errno = curl_errno($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    if ($errno || !is_string($out)) return ['status' => 0, 'data' => []];
    $json = json_decode($out, true);
    return ['status' => $status, 'data' => is_array($json) ? $json : ($json === null ? [] : ['value' => $json])];
}

/** The transport in use: dokployHttp, or the one a test installed. */
function dokployCall(string $method, string $op, array $data = []): array {
    $transport = $GLOBALS['dokployTransport'] ?? 'dokployHttp';
    return $transport($method, $op, $data);
}
function dokployOk(array $r): bool { return $r['status'] >= 200 && $r['status'] < 300; }

/** Why a call failed, for the administrator (never Dokploy's raw error text: it can carry internals). */
function dokployWhy(array $r, string $doing): string {
    return match (true) {
        $r['status'] === 0 => "No se pudo conectar con Dokploy al $doing.",
        $r['status'] === 401 || $r['status'] === 403 => 'Dokploy rechazó la clave (DOKPLOY_API_KEY) o no tiene permiso para esto.',
        $r['status'] === 404 => "Dokploy no encontró lo que se pidió al $doing.",
        $r['status'] === 400 => "Dokploy no aceptó los datos al $doing.",
        default => "Dokploy respondió con un error ({$r['status']}) al $doing.",
    };
}

// ---------------------------------------------------------------- accounts by DNI

/** The 11 digits of a DNI account from its internal e-mail (dni-<digits>@accounts.hashcod.internal), or null. */
function dokployDniFromEmail(string $email): ?string {
    return preg_match('/^dni-(\d{11})@accounts\.hashcod\.internal$/D', strtolower($email), $m) ? $m[1] : null;
}
function dokployDniValid($dni): bool { return is_string($dni) && preg_match('/^\d{11}$/D', $dni) === 1; }
function dokployDniLabel(string $dni): string { return substr($dni, 0, 4) . '-' . substr($dni, 4, 4) . '-' . substr($dni, 8, 3); }
function dokployProjectName(string $dni): string { return 'dni-' . dokployDniLabel($dni); }

function dokployDb(): PDO {
    static $pdo = null;
    if ($pdo instanceof PDO) return $pdo;
    $pdo = constanciaDb();
    $pdo->exec('CREATE TABLE IF NOT EXISTS admin_dokploy_projects (dni TEXT PRIMARY KEY, project_id TEXT NOT NULL, environment_id TEXT NOT NULL, created_at BIGINT NOT NULL)');
    $pdo->exec('CREATE TABLE IF NOT EXISTS admin_dokploy_apps (application_id TEXT PRIMARY KEY, dni TEXT NOT NULL, name TEXT NOT NULL, source TEXT NOT NULL, host TEXT NOT NULL DEFAULT \'\', created_at BIGINT NOT NULL)');
    return $pdo;
}
function dokployRows(string $sql, array $args = []): array { $st = dokployDb()->prepare($sql); $st->execute($args); return $st->fetchAll(PDO::FETCH_ASSOC); }

// ---------------------------------------------------------------- validation

/** A platform's name: letters, digits, spaces and dashes, 2 to 40 characters. */
function dokployCleanName($name): ?string {
    if (!is_string($name)) return null;
    $name = trim(preg_replace('/\s+/u', ' ', $name) ?? '');
    return preg_match('/^[\p{L}\p{N}][\p{L}\p{N} _-]{1,39}$/u', $name) ? $name : null;
}
/** DNS label from a name: «Mi Tienda» → «mi-tienda». */
function dokploySlug(string $name): string {
    $s = strtolower(strtr($name, ['á' => 'a', 'é' => 'e', 'í' => 'i', 'ó' => 'o', 'ú' => 'u', 'ü' => 'u', 'ñ' => 'n', 'Á' => 'a', 'É' => 'e', 'Í' => 'i', 'Ó' => 'o', 'Ú' => 'u', 'Ñ' => 'n']));
    $s = trim(preg_replace('/[^a-z0-9]+/', '-', $s) ?? '', '-');
    return substr($s !== '' ? $s : 'app', 0, 40);
}
/**
 * The source of a platform: a public https Git repository (no credentials in the address, no IP addresses or internal names) or a
 * public Docker image. Returns the normalized source or a string with what is wrong.
 */
function dokployCleanSource($source): array|string {
    if (!is_array($source)) return 'Indica de dónde sale la plataforma.';
    if (($source['type'] ?? '') === 'docker') {
        $image = trim((string)($source['image'] ?? ''));
        if (!preg_match('#^(?=.{1,200}$)[a-z0-9]+(?:[._-][a-z0-9]+)*(?::\d{2,5})?(?:/[a-z0-9]+(?:[._-][a-z0-9]+)*)*(?::[A-Za-z0-9_][A-Za-z0-9._-]{0,127})?(?:@sha256:[a-f0-9]{64})?$#', $image)) return 'La imagen de Docker no es válida (ejemplo: nginx:1.27 o ghcr.io/usuario/app:1.0).';
        return ['type' => 'docker', 'image' => $image];
    }
    if (($source['type'] ?? '') === 'git') {
        $url = trim((string)($source['url'] ?? ''));
        $parts = parse_url($url);
        $host = strtolower((string)($parts['host'] ?? ''));
        if (!is_array($parts) || ($parts['scheme'] ?? '') !== 'https' || isset($parts['user']) || isset($parts['pass']) || isset($parts['query']) || isset($parts['fragment']) || strlen($url) > 300
            || !preg_match('/^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/', $host) || preg_match('/\.(internal|local|localhost|lan|home|corp)$/', $host)
            || !preg_match('#^/[A-Za-z0-9._~/-]{1,200}$#', (string)($parts['path'] ?? '')) || str_contains((string)$parts['path'], '..')) {
            return 'El repositorio debe ser una dirección https pública, sin usuario ni contraseña (ejemplo: https://github.com/usuario/proyecto.git).';
        }
        $branch = trim((string)($source['branch'] ?? 'main')) ?: 'main';
        if (!preg_match('#^[a-zA-Z0-9._\-/]{1,100}$#', $branch) || str_contains($branch, '..')) return 'La rama no es válida.';
        $path = trim((string)($source['path'] ?? '/')) ?: '/';
        if (!preg_match('#^/[A-Za-z0-9._/-]{0,150}$#', $path) || str_contains($path, '..')) return 'La carpeta del proyecto no es válida (ejemplo: / o /apps/web).';
        $build = (string)($source['buildType'] ?? 'nixpacks');
        if (!isset(DOKPLOY_BUILD_TYPES[$build])) return 'El tipo de construcción no es válido.';
        return ['type' => 'git', 'url' => $url, 'branch' => $branch, 'path' => $path, 'buildType' => $build];
    }
    return 'Indica de dónde sale la plataforma: un repositorio Git o una imagen de Docker.';
}

// ---------------------------------------------------------------- reading Dokploy

/** Every application of every project Dokploy knows, by project id: [projectId => ['environmentId', 'apps' => [applicationId => row]]]. */
function dokployProjects(): ?array {
    $r = dokployCall('GET', 'project.all');
    if (!dokployOk($r)) return null;
    $out = [];
    foreach ($r['data'] as $project) {
        if (!is_array($project) || !is_string($project['projectId'] ?? null)) continue;
        $envs = is_array($project['environments'] ?? null) ? $project['environments'] : [];
        $apps = []; $environmentId = '';
        foreach ($envs as $env) {
            if (!is_array($env)) continue;
            if ($environmentId === '' && is_string($env['environmentId'] ?? null)) $environmentId = $env['environmentId'];
            foreach (is_array($env['applications'] ?? null) ? $env['applications'] : [] as $app) if (is_array($app) && is_string($app['applicationId'] ?? null)) $apps[$app['applicationId']] = $app;
        }
        $out[$project['projectId']] = ['name' => (string)($project['name'] ?? ''), 'environmentId' => $environmentId, 'apps' => $apps];
    }
    return $out;
}

/** What the page shows of one platform. */
function dokployAppView(array $row, ?array $remote): array {
    $status = is_array($remote) ? (string)($remote['applicationStatus'] ?? 'idle') : 'missing';
    return ['id' => $row['application_id'], 'name' => $row['name'], 'status' => $status, 'statusLabel' => DOKPLOY_STATUS[$status] ?? ($status === 'missing' ? 'Ya no está en Dokploy' : $status),
        'source' => json_decode((string)$row['source'], true) ?: [], 'host' => (string)$row['host'], 'createdAt' => (int)$row['created_at']];
}

/**
 * The page's data: whether Dokploy is set up and answering, and every DNI account with its project and platforms.
 * $accounts: adminAccountsList()['accounts'] (injectable for tests).
 */
function dokployOverview(?array $accounts = null): array {
    $out = ['ok' => true, 'configured' => dokployConfigured(), 'online' => false, 'version' => '', 'appsDomain' => dokployAppsDomain(), 'buildTypes' => DOKPLOY_BUILD_TYPES, 'maxApps' => DOKPLOY_MAX_APPS,
        'missing' => array_values(array_filter([dokployUrl() === '' ? 'DOKPLOY_URL' : '', dokployKey() === '' ? 'DOKPLOY_API_KEY' : ''])), 'accounts' => [], 'accountsError' => ''];
    $remote = null;
    if ($out['configured']) {
        $remote = dokployProjects();
        $out['online'] = $remote !== null;
        if ($out['online']) { $v = dokployCall('GET', 'settings.getDokployVersion'); if (dokployOk($v)) $out['version'] = mb_substr((string)($v['data']['value'] ?? (is_string($v['data'][0] ?? null) ? $v['data'][0] : '')), 0, 24); }
    }
    if ($accounts === null) {
        require_once __DIR__ . '/admin-accounts-lib.php';
        $list = adminAccountsList();
        if (empty($list['ok'])) { $out['accountsError'] = (string)($list['error'] ?? 'No se pudieron leer las cuentas.'); $accounts = []; } else $accounts = $list['accounts'];
    }
    $projects = []; foreach (dokployRows('SELECT * FROM admin_dokploy_projects') as $p) $projects[$p['dni']] = $p;
    $apps = []; foreach (dokployRows('SELECT * FROM admin_dokploy_apps ORDER BY created_at') as $a) $apps[$a['dni']][] = $a;
    foreach ($accounts as $account) {
        $dni = dokployDniFromEmail((string)($account['email'] ?? ''));
        if ($dni === null) continue;   // only DNI accounts get platforms
        $project = $projects[$dni] ?? null;
        $inDokploy = $project && $remote !== null ? ($remote[$project['project_id']] ?? null) : null;
        $out['accounts'][] = ['id' => $account['id'], 'dni' => $dni, 'dniLabel' => dokployDniLabel($dni), 'createdAt' => (int)($account['createdAt'] ?? 0), 'pro' => !empty($account['pro']), 'banned' => !empty($account['banned']),
            'project' => $project ? ['id' => $project['project_id'], 'name' => dokployProjectName($dni), 'missing' => $remote !== null && $inDokploy === null] : null,
            'apps' => array_map(fn($row) => dokployAppView($row, $remote === null ? ['applicationStatus' => 'unknown'] : ($inDokploy['apps'][$row['application_id']] ?? null)), $apps[$dni] ?? [])];
    }
    return $out;
}

// ---------------------------------------------------------------- actions

function dokployFail(string $error, int $status = 400): array { return ['ok' => false, 'status' => $status, 'error' => $error]; }

/** The account's project, created in Dokploy the first time. Returns the stored row or a failure. */
function dokployEnsureProject(string $dni): array {
    $row = dokployRows('SELECT * FROM admin_dokploy_projects WHERE dni = ?', [$dni])[0] ?? null;
    if ($row) {
        $check = dokployCall('GET', 'project.one', ['projectId' => $row['project_id']]);
        if (dokployOk($check)) return ['ok' => true, 'project' => $row];
        if ($check['status'] !== 404) return dokployFail(dokployWhy($check, 'leer el proyecto'), 502);
        dokployDb()->prepare('DELETE FROM admin_dokploy_projects WHERE dni = ?')->execute([$dni]);   // deleted inside Dokploy: start again
    }
    $created = dokployCall('POST', 'project.create', ['name' => dokployProjectName($dni), 'description' => 'Plataformas de la cuenta DNI ' . dokployDniLabel($dni) . ' (Hashcod Codespace)']);
    if (!dokployOk($created)) return dokployFail(dokployWhy($created, 'crear el proyecto'), 502);
    $data = $created['data'];
    $projectId = (string)($data['project']['projectId'] ?? $data['projectId'] ?? '');
    $environmentId = (string)($data['environment']['environmentId'] ?? '');
    if ($projectId !== '' && $environmentId === '') {   // older or newer answers: ask for the project's environments
        $one = dokployCall('GET', 'project.one', ['projectId' => $projectId]);
        foreach (is_array($one['data']['environments'] ?? null) ? $one['data']['environments'] : [] as $env) if (is_string($env['environmentId'] ?? null)) { $environmentId = $env['environmentId']; break; }
    }
    if ($projectId === '' || $environmentId === '') return dokployFail('Dokploy creó el proyecto pero no devolvió su entorno. Revisa la versión de Dokploy.', 502);
    $row = ['dni' => $dni, 'project_id' => $projectId, 'environment_id' => $environmentId, 'created_at' => time()];
    dokployDb()->prepare('INSERT INTO admin_dokploy_projects (dni, project_id, environment_id, created_at) VALUES (?, ?, ?, ?)')->execute(array_values($row));
    dokployAudit('dokploy-project-create', $dni, $projectId);
    return ['ok' => true, 'project' => $row, 'created' => true];
}

function dokployAudit(string $event, string $dni, string $target, array $extra = []): void {
    if (!function_exists('adminAuditAppend')) return;   // CLI tests without the admin stack
    adminAuditAppend($event, ['dni' => substr($dni, 0, 4) . '…' . substr($dni, -3), 'target' => $target] + $extra);
}

/** Creates a platform for the account (project → application → source → domain) and starts its first deployment. */
function dokployAppCreate($dni, $name, $source, $port = null): array {
    if (!dokployConfigured()) return dokployFail('Dokploy no está configurado en este servidor.', 503);
    if (!dokployDniValid($dni)) return dokployFail('La cuenta no es válida.');
    $name = dokployCleanName($name);
    if ($name === null) return dokployFail('El nombre debe tener de 2 a 40 letras, números, espacios o guiones.');
    $source = dokployCleanSource($source);
    if (is_string($source)) return dokployFail($source);
    $port = $port === null || $port === '' ? ($source['type'] === 'docker' ? 80 : 3000) : (is_numeric($port) ? (int)$port : 0);
    if ($port < 1 || $port > 65535) return dokployFail('El puerto debe estar entre 1 y 65535.');
    $mine = dokployRows('SELECT name FROM admin_dokploy_apps WHERE dni = ?', [$dni]);
    if (count($mine) >= DOKPLOY_MAX_APPS) return dokployFail('Esta cuenta ya tiene el máximo de ' . DOKPLOY_MAX_APPS . ' plataformas.', 409);
    foreach ($mine as $m) if (dokploySlug($m['name']) === dokploySlug($name)) return dokployFail('Esta cuenta ya tiene una plataforma con ese nombre.', 409);

    $project = dokployEnsureProject($dni);
    if (!$project['ok']) return $project;
    $created = dokployCall('POST', 'application.create', ['name' => $name, 'description' => 'Cuenta DNI ' . dokployDniLabel($dni), 'environmentId' => $project['project']['environment_id']]);
    $applicationId = (string)($created['data']['applicationId'] ?? '');
    if (!dokployOk($created) || $applicationId === '') return dokployFail(dokployWhy($created, 'crear la plataforma'), 502);
    // from here on a failure removes the half-made application, so nothing is left behind in Dokploy
    $undo = static function (array $r, string $doing) use ($applicationId): array { dokployCall('POST', 'application.delete', ['applicationId' => $applicationId]); return dokployFail(dokployWhy($r, $doing), 502); };
    if ($source['type'] === 'docker') {
        $r = dokployCall('POST', 'application.saveDockerProvider', ['applicationId' => $applicationId, 'dockerImage' => $source['image'], 'username' => null, 'password' => null, 'registryUrl' => null]);
        if (!dokployOk($r)) return $undo($r, 'guardar la imagen');
    } else {
        $r = dokployCall('POST', 'application.saveGitProvider', ['applicationId' => $applicationId, 'customGitUrl' => $source['url'], 'customGitBranch' => $source['branch'], 'customGitBuildPath' => $source['path'], 'watchPaths' => null, 'enableSubmodules' => false]);
        if (!dokployOk($r)) return $undo($r, 'guardar el repositorio');
        $r = dokployCall('POST', 'application.saveBuildType', ['applicationId' => $applicationId, 'buildType' => $source['buildType'], 'dockerfile' => $source['buildType'] === 'dockerfile' ? 'Dockerfile' : null,
            'dockerContextPath' => null, 'dockerBuildStage' => null, 'herokuVersion' => null, 'railpackVersion' => null]);
        if (!dokployOk($r)) return $undo($r, 'guardar el tipo de construcción');
    }
    $host = '';
    if (dokployAppsDomain() !== '') {
        $host = substr(dokploySlug($name), 0, 40) . '-' . substr($dni, -4) . '.' . dokployAppsDomain();
        $r = dokployCall('POST', 'domain.create', ['host' => $host, 'path' => '/', 'port' => $port, 'https' => true, 'certificateType' => 'letsencrypt', 'applicationId' => $applicationId, 'domainType' => 'application']);
        if (!dokployOk($r)) return $undo($r, 'asignar el dominio');
    }
    dokployDb()->prepare('INSERT INTO admin_dokploy_apps (application_id, dni, name, source, host, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        ->execute([$applicationId, $dni, $name, (string)json_encode($source + ['port' => $port], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), $host, time()]);
    dokployAudit('dokploy-app-create', $dni, $applicationId, ['source' => $source['type']]);
    $deploy = dokployCall('POST', 'application.deploy', ['applicationId' => $applicationId, 'title' => 'Primer despliegue', 'description' => 'Lanzado desde el panel de administración']);
    return ['ok' => true, 'status' => 200, 'applicationId' => $applicationId, 'host' => $host, 'deploying' => dokployOk($deploy),
        'note' => dokployOk($deploy) ? '' : 'La plataforma se creó, pero el primer despliegue no arrancó: ' . dokployWhy($deploy, 'desplegar')];
}

/**
 * deploy | redeploy | stop | start | delete on one platform. The platform must be registered to that account AND be inside that
 * account's project in Dokploy; otherwise nothing is sent.
 */
function dokployAppAction($dni, $applicationId, string $action): array {
    if (!dokployConfigured()) return dokployFail('Dokploy no está configurado en este servidor.', 503);
    if (!dokployDniValid($dni) || !is_string($applicationId) || !preg_match('/^[A-Za-z0-9_-]{6,64}$/D', $applicationId)) return dokployFail('Solicitud no válida.');
    if (!in_array($action, ['deploy', 'redeploy', 'stop', 'start', 'delete'], true)) return dokployFail('Acción no válida.');
    $row = dokployRows('SELECT * FROM admin_dokploy_apps WHERE application_id = ? AND dni = ?', [$applicationId, $dni])[0] ?? null;
    $project = dokployRows('SELECT * FROM admin_dokploy_projects WHERE dni = ?', [$dni])[0] ?? null;
    if (!$row || !$project) return dokployFail('Esa plataforma no pertenece a esta cuenta.', 404);
    $remote = dokployProjects();
    if ($remote === null) return dokployFail('No se pudo conectar con Dokploy.', 502);
    $there = isset($remote[$project['project_id']]['apps'][$applicationId]);
    if ($action === 'delete') {
        if ($there) { $r = dokployCall('POST', 'application.delete', ['applicationId' => $applicationId]); if (!dokployOk($r)) return dokployFail(dokployWhy($r, 'eliminar la plataforma'), 502); }
        dokployDb()->prepare('DELETE FROM admin_dokploy_apps WHERE application_id = ?')->execute([$applicationId]);
        dokployAudit('dokploy-app-delete', $dni, $applicationId);
        return ['ok' => true, 'status' => 200];
    }
    if (!$there) return dokployFail('Esa plataforma ya no está en el proyecto de esta cuenta en Dokploy.', 404);
    $r = dokployCall('POST', 'application.' . $action, ['applicationId' => $applicationId] + (in_array($action, ['deploy', 'redeploy'], true) ? ['title' => 'Despliegue manual', 'description' => 'Lanzado desde el panel de administración'] : []));
    if (!dokployOk($r)) return dokployFail(dokployWhy($r, ['deploy' => 'desplegar', 'redeploy' => 'volver a desplegar', 'stop' => 'detener', 'start' => 'iniciar'][$action]), 502);
    dokployAudit('dokploy-app-' . $action, $dni, $applicationId);
    return ['ok' => true, 'status' => 200];
}

/**
 * /api/admin/dokploy (behind adminRequire()).
 *   GET                                                       the overview
 *   POST {"op": "project", "dni"}                             creates the account's project
 *   POST {"op": "create", "dni", "name", "source", "port"}     creates and launches a platform
 *   POST {"op": "deploy"|"redeploy"|"stop"|"start"|"delete", "dni", "applicationId"}
 */
function dokployApi(): void {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    $say = static function (int $status, array $body): void { http_response_code($status); echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE); };
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    try {
        if ($method === 'GET') { $say(200, dokployOverview()); return; }
        if ($method !== 'POST') { $say(405, ['ok' => false, 'error' => 'Método no permitido.']); return; }
        $raw = file_get_contents('php://input', false, null, 0, 8193);
        $in = is_string($raw) && strlen($raw) <= 8192 ? json_decode($raw, true) : null;
        if (!is_array($in) || !is_string($in['op'] ?? null)) { $say(400, ['ok' => false, 'error' => 'Solicitud no válida.']); return; }
        if ($in['op'] === 'delete' && function_exists('adminRequireAction')) adminRequireAction('dokploy-app-delete', (string)($in['applicationId'] ?? ''));   // with dual entry armed: a passkey proof for exactly this platform
        $out = match ($in['op']) {
            'project' => !dokployConfigured() ? dokployFail('Dokploy no está configurado en este servidor.', 503) : (!dokployDniValid($in['dni'] ?? null) ? dokployFail('La cuenta no es válida.') : dokployEnsureProject($in['dni']) + ['status' => 200]),
            'create' => dokployAppCreate($in['dni'] ?? null, $in['name'] ?? null, $in['source'] ?? null, $in['port'] ?? null),
            'deploy', 'redeploy', 'stop', 'start', 'delete' => dokployAppAction($in['dni'] ?? null, $in['applicationId'] ?? null, $in['op']),
            default => dokployFail('Acción no válida.'),
        };
        $status = (int)($out['status'] ?? ($out['ok'] ? 200 : 400));
        unset($out['status'], $out['project']);
        $say($status, $out);
    } catch (Throwable $e) {
        error_log('[admin-dokploy] ' . get_class($e));
        $say(500, ['ok' => false, 'error' => 'No se pudo completar la acción.']);
    }
}
