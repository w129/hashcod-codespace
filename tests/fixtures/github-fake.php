<?php
declare(strict_types=1);
// GitHub falso para las pruebas de la tooldock (toolbook-dock-lib.php), servido por HTTPS con tests/e2e/lib/https-front.js.
// API: /repos/{dueño}/{repo} · avatares: /u/{id}. Repos: acme/rocket (público), acme/secret (privado), acme/limit (403 límite),
// cualquier otro 404. GITHUB_FAKE_LOG (opcional): un archivo donde se anota cada pedido (para contar consultas y ver la cabecera).
$path = (string)parse_url((string)($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH);
$log = getenv('GITHUB_FAKE_LOG');
if (is_string($log) && $log !== '') file_put_contents($log, json_encode(['path' => $path, 'auth' => $_SERVER['HTTP_AUTHORIZATION'] ?? '', 'ua' => $_SERVER['HTTP_USER_AGENT'] ?? '']) . "\n", FILE_APPEND);

if (preg_match('~^/u/(\d+)$~', $path, $m)) {
    if ($m[1] === '4242') { header('Content-Type: image/png'); echo base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='); exit; }
    if ($m[1] === '777') { header('Content-Type: image/png'); echo '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'; exit; }   // no es una imagen
    http_response_code(404); exit;
}
if (!preg_match('~^/repos/([^/]+)/([^/]+)$~', $path, $m)) { http_response_code(404); exit; }
header('Content-Type: application/json; charset=utf-8');
$full = strtolower(rawurldecode($m[1]) . '/' . rawurldecode($m[2]));
$stars = (int)(getenv('GITHUB_FAKE_STARS') ?: 1234);
$repo = fn(string $owner, string $name, int $id, string $type, bool $private) => [
    'full_name' => "$owner/$name", 'name' => $name, 'private' => $private, 'visibility' => $private ? 'private' : 'public',
    'owner' => ['login' => $owner, 'id' => $id, 'type' => $type, 'avatar_url' => "https://avatars.githubusercontent.com/u/$id?v=4"],
    'description' => 'Cohete <b>de prueba</b> para la tooldock', 'homepage' => 'javascript:alert(1)', 'language' => 'TypeScript',
    'stargazers_count' => $stars, 'forks_count' => 56, 'subscribers_count' => 7, 'open_issues_count' => 3,
    'license' => ['spdx_id' => 'MIT', 'name' => 'MIT License'], 'topics' => ['ui', 'react', 'dock'], 'default_branch' => 'main',
    'archived' => false, 'fork' => false, 'created_at' => '2023-04-01T10:00:00Z', 'pushed_at' => '2026-11-30T12:00:00Z', 'updated_at' => '2026-12-01T08:00:00Z',
];
switch ($full) {
    case 'acme/rocket': echo json_encode($repo('acme', 'rocket', 4242, 'Organization', false)); break;
    case 'lune/notes': echo json_encode(['homepage' => 'https://lune.example'] + $repo('lune', 'notes', 777, 'User', false)); break;
    case 'acme/secret': echo json_encode($repo('acme', 'secret', 4242, 'Organization', true)); break;   // privado: la dock lo rechaza
    case 'acme/limit': http_response_code(403); echo json_encode(['message' => 'API rate limit exceeded']); break;
    default: http_response_code(404); echo json_encode(['message' => 'Not Found']);
}
