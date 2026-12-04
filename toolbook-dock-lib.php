<?php
declare(strict_types=1);
/**
 * Tooldock de la Toolbook (docs/TOOLDOCK.md, center-empty-state-build/ToolbookPanel.jsx): los repositorios de GitHub y los bloques de
 * código que cada persona pone en su dock, en el orden en que los deja.
 *
 * - Dueño: la cuenta con sesión («u:<uid>», la misma dock en cualquier dispositivo) o, sin cuenta, el navegador (pjOwner()).
 * - Un repositorio se agrega con su enlace; el servidor pide sus datos a la API de GitHub (con GITHUB_TOKEN si existe, para no
 *   quedarse sin consultas) y guarda una copia. Solo repositorios PÚBLICOS: uno privado se rechaza aunque el token del servidor lo vea.
 * - La foto del dueño del repositorio (su avatar de GitHub) se sirve desde la plataforma (/api/toolbook/avatar), así la página no
 *   carga imágenes de otro sitio y GitHub no ve quién mira la dock. Solo de dueños que están en la dock de quien pregunta.
 * - Un bloque de código es texto con su lenguaje y su título; la dock lo dibuja con el mismo Markdown del MCSI skill-creation.
 * Almacén: PostgreSQL compartido (shared-kv.php) si está; si no, un archivo JSON por dueño con bloqueo.
 */
require_once __DIR__ . '/shared-kv.php';
require_once __DIR__ . '/platform-journal-lib.php';

const TBD_NS = 'toolbook-dock';
const TBD_MAX_REPOS = 24;
const TBD_MAX_CODE = 24;
const TBD_CODE_BYTES = 64 * 1024;
const TBD_TOTAL_BYTES = 1536 * 1024;
const TBD_STALE = 6 * 3600;              // los datos de un repositorio se refrescan al abrir su tarjeta si tienen más de 6 horas
const TBD_AVATAR_TTL = 7 * 86400;
const TBD_LANGS = ['typescript', 'javascript', 'tsx', 'jsx', 'python', 'php', 'go', 'rust', 'java', 'kotlin', 'swift', 'c', 'cpp', 'csharp',
    'ruby', 'html', 'css', 'json', 'yaml', 'toml', 'sql', 'bash', 'powershell', 'dockerfile', 'markdown', 'text'];

/** «https://github.com/dueño/repo(.git)(/lo-que-sea)», «github.com/dueño/repo» o «dueño/repo» → [dueño, repo], o null. */
function tbdParseRepo(string $value): ?array {
    $v = trim($value);
    if (strlen($v) > 300) return null;
    if (preg_match('~^(?:https://)?(?:www\.)?github\.com/([^/\s?#]+)/([^/\s?#]+)(?:[/?#].*)?$~iD', $v, $m) !== 1
        && preg_match('~^([^/\s:]+)/([^/\s?#]+)$~D', $v, $m) !== 1) return null;
    $owner = $m[1]; $repo = preg_replace('/\.git$/i', '', $m[2]);
    if (preg_match('/^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/D', $owner) !== 1) return null;
    if (preg_match('/^[A-Za-z0-9_.-]{1,100}$/D', $repo) !== 1 || $repo === '.' || $repo === '..') return null;
    return [$owner, $repo];
}

function tbdApiBase(): string {
    $base = rtrim((string)(getenv('HASHCOD_GITHUB_API') ?: 'https://api.github.com'), '/');
    return str_starts_with($base, 'https://') ? $base : 'https://api.github.com';   // solo HTTPS
}
function tbdAvatarBase(): string {
    $base = rtrim((string)(getenv('HASHCOD_GITHUB_AVATARS') ?: 'https://avatars.githubusercontent.com'), '/');
    return str_starts_with($base, 'https://') ? $base : 'https://avatars.githubusercontent.com';
}
function tbdToken(): string {
    foreach (['GITHUB_TOKEN', 'GH_TOKEN'] as $name) { $v = trim((string)getenv($name)); if ($v !== '') return $v; }
    return '';
}

/** GET HTTPS con límites: [status, cuerpo, tipo] o null si no hubo conexión. */
function tbdHttpGet(string $url, array $headers, int $maxBytes): ?array {
    $ch = curl_init($url);
    $body = '';
    $opts = [CURLOPT_RETURNTRANSFER => false, CURLOPT_FOLLOWLOCATION => false, CURLOPT_PROTOCOLS => CURLPROTO_HTTPS, CURLOPT_TIMEOUT => 6, CURLOPT_CONNECTTIMEOUT => 4,
        CURLOPT_HTTPHEADER => $headers, CURLOPT_SSL_VERIFYPEER => true, CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_WRITEFUNCTION => function ($ch, string $chunk) use (&$body, $maxBytes) { $body .= $chunk; return strlen($body) > $maxBytes ? 0 : strlen($chunk); }];
    $ca = getenv('HASHCOD_GITHUB_CA');   // solo pruebas: la CA del GitHub falso local
    if (is_string($ca) && $ca !== '' && is_file($ca)) $opts[CURLOPT_CAINFO] = $ca;
    curl_setopt_array($ch, $opts);
    $ok = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $type = (string)curl_getinfo($ch, CURLINFO_CONTENT_TYPE);
    curl_close($ch);
    if ($ok === false || $status === 0) return null;
    return [$status, $body, $type];
}

/** Los datos públicos de un repositorio, o ['error' => código]. */
function tbdFetchRepo(string $owner, string $repo): array {
    $headers = ['Accept: application/vnd.github+json', 'X-GitHub-Api-Version: 2022-11-28', 'User-Agent: hashcod-codespace-tooldock'];
    if (($token = tbdToken()) !== '') $headers[] = 'Authorization: Bearer ' . $token;
    $r = tbdHttpGet(tbdApiBase() . '/repos/' . rawurlencode($owner) . '/' . rawurlencode($repo), $headers, 512 * 1024);
    if ($r === null) return ['error' => 'github_unreachable'];
    [$status, $body] = $r;
    if ($status === 404 || $status === 451) return ['error' => 'not_found'];
    if ($status === 403 || $status === 429) return ['error' => 'rate_limited'];
    if ($status !== 200) return ['error' => 'github_error'];
    $d = json_decode($body, true);
    if (!is_array($d) || !is_string($d['full_name'] ?? null)) return ['error' => 'github_error'];
    if (($d['private'] ?? true) !== false || ($d['visibility'] ?? 'public') !== 'public') return ['error' => 'not_found'];   // nunca uno privado
    return ['meta' => tbdMeta($d)];
}

/** Solo lo que muestra la tarjeta, con tipos y largos acotados. */
function tbdMeta(array $d): array {
    $text = fn($v, int $n) => is_string($v) ? mb_substr($v, 0, $n) : '';
    $count = fn($v) => is_int($v) && $v >= 0 ? $v : 0;
    $date = fn($v) => is_string($v) && preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/D', $v) === 1 ? $v : null;
    $owner = is_array($d['owner'] ?? null) ? $d['owner'] : [];
    $license = is_array($d['license'] ?? null) ? $d['license'] : [];
    $homepage = $text($d['homepage'] ?? '', 300);
    return [
        'fullName' => $text($d['full_name'], 140), 'name' => $text($d['name'] ?? '', 100), 'owner' => $text($owner['login'] ?? '', 39),
        'ownerId' => $count($owner['id'] ?? 0), 'ownerType' => ($owner['type'] ?? '') === 'Organization' ? 'Organization' : 'User',
        'description' => $text($d['description'] ?? '', 400), 'homepage' => preg_match('~^https://[^\s]+$~', $homepage) === 1 ? $homepage : '',
        'language' => $text($d['language'] ?? '', 40), 'stars' => $count($d['stargazers_count'] ?? 0), 'forks' => $count($d['forks_count'] ?? 0),
        'watchers' => $count($d['subscribers_count'] ?? 0), 'issues' => $count($d['open_issues_count'] ?? 0),
        'license' => $text(($license['spdx_id'] ?? '') === 'NOASSERTION' ? ($license['name'] ?? '') : ($license['spdx_id'] ?? ''), 60),
        'topics' => array_values(array_slice(array_filter(array_map(fn($t) => $text($t, 40), is_array($d['topics'] ?? null) ? $d['topics'] : [])), 0, 8)),
        'defaultBranch' => $text($d['default_branch'] ?? '', 100), 'archived' => ($d['archived'] ?? false) === true, 'fork' => ($d['fork'] ?? false) === true,
        'createdAt' => $date($d['created_at'] ?? null), 'pushedAt' => $date($d['pushed_at'] ?? null), 'updatedAt' => $date($d['updated_at'] ?? null),
        'fetchedAt' => time(),
    ];
}

// ---- almacén
function tbdFile(string $owner): string {
    $dir = __DIR__ . '/data_storage/toolbook-dock';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    return $dir . '/' . hash('sha256', $owner) . '.json';
}
function tbdDecode(?string $raw): array {
    $d = $raw !== null && $raw !== '' ? json_decode($raw, true) : null;
    return is_array($d) && is_array($d['items'] ?? null) ? $d : ['items' => [], 'v' => 0];
}
function tbdRead(string $owner): array {
    if (sharedKvEnabled()) return tbdDecode(sharedKvGet(TBD_NS, $owner));
    $f = tbdFile($owner);
    return tbdDecode(is_file($f) ? (string)file_get_contents($f) : null);
}
/** Cambia la dock de forma atómica: $fn(dock) devuelve [dock nueva, resultado] o lanza TbdError. */
function tbdUpdate(string $owner, callable $fn) {
    $result = null;
    $apply = function (array $dock) use ($fn, &$result): string {
        [$next, $result] = $fn($dock);
        $next['v'] = (int)($dock['v'] ?? 0) + 1;
        $json = (string)json_encode($next, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        if (strlen($json) > TBD_TOTAL_BYTES) throw new TbdError('too_big', 'Tu tooldock llegó a su tamaño máximo: quita algún bloque de código.', 413);
        return $json;
    };
    if (sharedKvEnabled()) {
        sharedKvUpdate(TBD_NS, $owner, fn(?string $raw) => ['write', $apply(tbdDecode($raw))], true);
        return $result;
    }
    $h = fopen(tbdFile($owner), 'c+');
    if ($h === false) throw new RuntimeException('toolbook_storage');
    try {
        flock($h, LOCK_EX);
        $json = $apply(tbdDecode((string)stream_get_contents($h)));
        ftruncate($h, 0); rewind($h); fwrite($h, $json); fflush($h);
        return $result;
    } finally { flock($h, LOCK_UN); fclose($h); }
}

final class TbdError extends RuntimeException {
    public function __construct(public string $codeName, string $message, public int $status = 400) { parent::__construct($message); }
}

function tbdId(): string { return bin2hex(random_bytes(6)); }
function tbdCount(array $dock, string $type): int { return count(array_filter($dock['items'], fn($i) => ($i['type'] ?? '') === $type)); }
function tbdFind(array $dock, string $id): int {
    foreach ($dock['items'] as $i => $item) if (($item['id'] ?? '') === $id) return $i;
    return -1;
}
function tbdRepoError(string $code): TbdError {
    return match ($code) {
        'not_found' => new TbdError('not_found', 'No encontramos ese repositorio en GitHub, o es privado. Solo se agregan repositorios públicos.', 404),
        'rate_limited' => new TbdError('rate_limited', 'GitHub está limitando las consultas. Intenta de nuevo en unos minutos.', 503),
        'github_unreachable' => new TbdError('github_unreachable', 'No se pudo conectar con GitHub. Intenta de nuevo.', 502),
        default => new TbdError('github_error', 'GitHub no respondió bien. Intenta de nuevo.', 502),
    };
}
function tbdCleanCode(array $in, ?array $old = null): array {
    $title = trim(preg_replace('/\s+/u', ' ', (string)($in['title'] ?? $old['title'] ?? '')));
    $lang = strtolower(trim((string)($in['lang'] ?? $old['lang'] ?? 'text')));
    $code = (string)($in['code'] ?? $old['code'] ?? '');
    if (!mb_check_encoding($title, 'UTF-8') || !mb_check_encoding($code, 'UTF-8')) throw new TbdError('bad_text', 'El texto no es válido.');
    if ($title === '') throw new TbdError('title_required', 'Ponle un título al bloque.');
    if (mb_strlen($title) > 80) throw new TbdError('title_long', 'El título puede tener hasta 80 caracteres.');
    if (!in_array($lang, TBD_LANGS, true)) throw new TbdError('bad_lang', 'Ese lenguaje no está en la lista.');
    if (trim($code) === '') throw new TbdError('code_required', 'Escribe o pega el código.');
    if (strlen($code) > TBD_CODE_BYTES) throw new TbdError('code_long', 'Cada bloque puede tener hasta 64 KB.', 413);
    return ['title' => $title, 'lang' => $lang, 'code' => str_replace("\r\n", "\n", $code)];
}

/** Una acción sobre la dock de $owner; devuelve la dock nueva (y lo que haga falta). Lanza TbdError con el mensaje para la persona. */
function tbdAction(string $owner, array $in): array {
    $action = (string)($in['action'] ?? '');
    $now = time();
    if ($action === 'add-repo') {
        $ref = tbdParseRepo((string)($in['url'] ?? ''));
        if ($ref === null) throw new TbdError('bad_url', 'Pega el enlace de un repositorio de GitHub, por ejemplo https://github.com/vercel/next.js.');
        $dock = tbdRead($owner);
        foreach ($dock['items'] as $item) if (($item['type'] ?? '') === 'repo' && strcasecmp($item['repo']['fullName'] ?? '', $ref[0] . '/' . $ref[1]) === 0)
            throw new TbdError('duplicate', 'Ese repositorio ya está en tu tooldock.', 409);
        if (tbdCount($dock, 'repo') >= TBD_MAX_REPOS) throw new TbdError('full', 'Tu tooldock ya tiene ' . TBD_MAX_REPOS . ' repositorios: quita uno para agregar otro.', 409);
        $got = tbdFetchRepo($ref[0], $ref[1]);
        if (isset($got['error'])) throw tbdRepoError($got['error']);
        $meta = $got['meta'];
        $id = tbdId();
        tbdUpdate($owner, function (array $d) use ($meta, $id, $now) {
            foreach ($d['items'] as $item) if (($item['type'] ?? '') === 'repo' && strcasecmp($item['repo']['fullName'] ?? '', $meta['fullName']) === 0)
                throw new TbdError('duplicate', 'Ese repositorio ya está en tu tooldock.', 409);
            if (tbdCount($d, 'repo') >= TBD_MAX_REPOS) throw new TbdError('full', 'Tu tooldock ya tiene ' . TBD_MAX_REPOS . ' repositorios: quita uno para agregar otro.', 409);
            $d['items'][] = ['type' => 'repo', 'id' => $id, 'addedAt' => $now, 'repo' => $meta];
            return [$d, null];
        });
        return ['added' => $id];
    }
    if ($action === 'refresh') {
        $id = (string)($in['id'] ?? '');
        $dock = tbdRead($owner);
        $i = tbdFind($dock, $id);
        if ($i < 0 || ($dock['items'][$i]['type'] ?? '') !== 'repo') throw new TbdError('missing', 'Ese repositorio ya no está en tu tooldock.', 404);
        $old = $dock['items'][$i]['repo'];
        if ($now - (int)($old['fetchedAt'] ?? 0) < TBD_STALE && empty($in['force'])) return ['fresh' => true];
        [$o, $r] = explode('/', $old['fullName'], 2) + [1 => ''];
        $got = tbdFetchRepo($o, $r);
        if (($got['error'] ?? '') === 'not_found') {   // se borró o pasó a privado: deja de mostrar sus datos
            tbdUpdate($owner, function (array $d) use ($id) { $k = tbdFind($d, $id); if ($k >= 0) $d['items'][$k]['repo']['gone'] = true; return [$d, null]; });
            return ['gone' => true];
        }
        if (isset($got['error'])) return ['fresh' => false, 'error' => tbdRepoError($got['error'])->getMessage()];
        tbdUpdate($owner, function (array $d) use ($id, $got) { $k = tbdFind($d, $id); if ($k >= 0) $d['items'][$k]['repo'] = $got['meta']; return [$d, null]; });
        return ['fresh' => true];
    }
    if ($action === 'add-code') {
        $code = tbdCleanCode($in);
        $id = tbdId();
        tbdUpdate($owner, function (array $d) use ($code, $id, $now) {
            if (tbdCount($d, 'code') >= TBD_MAX_CODE) throw new TbdError('full', 'Tu tooldock ya tiene ' . TBD_MAX_CODE . ' bloques de código: quita uno para agregar otro.', 409);
            $d['items'][] = ['type' => 'code', 'id' => $id, 'addedAt' => $now, 'updatedAt' => $now] + $code;
            return [$d, null];
        });
        return ['added' => $id];
    }
    if ($action === 'update-code') {
        $id = (string)($in['id'] ?? '');
        tbdUpdate($owner, function (array $d) use ($in, $id, $now) {
            $k = tbdFind($d, $id);
            if ($k < 0 || ($d['items'][$k]['type'] ?? '') !== 'code') throw new TbdError('missing', 'Ese bloque ya no está en tu tooldock.', 404);
            $d['items'][$k] = array_merge($d['items'][$k], tbdCleanCode($in, $d['items'][$k]), ['updatedAt' => $now]);
            return [$d, null];
        });
        return [];
    }
    if ($action === 'remove') {
        $id = (string)($in['id'] ?? '');
        tbdUpdate($owner, function (array $d) use ($id) {
            $k = tbdFind($d, $id);
            if ($k < 0) throw new TbdError('missing', 'Eso ya no está en tu tooldock.', 404);
            array_splice($d['items'], $k, 1);
            return [$d, null];
        });
        return [];
    }
    if ($action === 'order') {
        $ids = $in['ids'] ?? null;
        if (!is_array($ids) || count($ids) > TBD_MAX_REPOS + TBD_MAX_CODE) throw new TbdError('bad_order', 'Orden no válido.');
        tbdUpdate($owner, function (array $d) use ($ids) {
            $byId = [];
            foreach ($d['items'] as $item) $byId[$item['id']] = $item;
            $ids = array_values(array_unique(array_map('strval', $ids)));
            // el orden nuevo tiene que ser exactamente los mismos elementos (otra pestaña pudo agregar o quitar algo: entonces se recarga)
            if (count($ids) !== count($byId) || array_diff($ids, array_keys($byId))) throw new TbdError('stale', 'Tu tooldock cambió en otra pestaña. Ya la recargamos.', 409);
            $d['items'] = array_map(fn($id) => $byId[$id], $ids);
            return [$d, null];
        });
        return [];
    }
    throw new TbdError('bad_action', 'Acción no válida.');
}

/** Lo que recibe el navegador: la dock en orden. */
function tbdPublic(array $dock): array {
    return ['items' => array_values($dock['items']), 'v' => (int)($dock['v'] ?? 0),
        'limits' => ['repos' => TBD_MAX_REPOS, 'code' => TBD_MAX_CODE, 'codeBytes' => TBD_CODE_BYTES], 'langs' => TBD_LANGS];
}

/** El avatar del dueño $ownerId (número de GitHub), si está en la dock de $owner: [bytes, tipo] o null. Caché local de 7 días. */
function tbdAvatar(string $owner, int $ownerId): ?array {
    if ($ownerId <= 0) return null;
    $known = false;
    foreach (tbdRead($owner)['items'] as $item) if ((int)($item['repo']['ownerId'] ?? 0) === $ownerId) { $known = true; break; }
    if (!$known) return null;
    $dir = __DIR__ . '/data_storage/toolbook-avatars';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    $file = $dir . '/' . $ownerId . '.img';
    if (is_file($file) && time() - (int)filemtime($file) < TBD_AVATAR_TTL) {
        $bytes = (string)file_get_contents($file);
        $type = tbdImageType($bytes);
        if ($type !== null) return [$bytes, $type];
    }
    $r = tbdHttpGet(tbdAvatarBase() . '/u/' . $ownerId . '?s=96&v=4', ['User-Agent: hashcod-codespace-tooldock', 'Accept: image/*'], 512 * 1024);
    if ($r === null || $r[0] !== 200) return null;
    $type = tbdImageType($r[1]);
    if ($type === null) return null;   // solo una imagen de verdad (por sus primeros bytes, no por lo que diga la cabecera)
    @file_put_contents($file . '.tmp', $r[1]); @rename($file . '.tmp', $file);
    return [$r[1], $type];
}
function tbdImageType(string $b): ?string {
    if (str_starts_with($b, "\x89PNG\r\n\x1a\n")) return 'image/png';
    if (str_starts_with($b, "\xFF\xD8\xFF")) return 'image/jpeg';
    if (str_starts_with($b, 'GIF87a') || str_starts_with($b, 'GIF89a')) return 'image/gif';
    if (str_starts_with($b, 'RIFF') && substr($b, 8, 4) === 'WEBP') return 'image/webp';
    return null;
}
