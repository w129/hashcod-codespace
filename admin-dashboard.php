<?php
// Administrator dashboard page. Only reachable after the admin entry (authorized network + signed ticket): anyone else is sent back to the start.
// The page is static markup + a bundle with example data; real admin data will come from /api/admin/* routes, which stay protected by adminRequire().
require_once __DIR__ . '/admin-device.php';

if (!adminCredentialAuthorized()) {
    header('Cache-Control: no-store, private');
    header('Location: /', true, 302);
    exit;
}

$version = static function (string $file): string {
    $path = __DIR__ . '/components/' . $file;
    return is_file($path) ? substr(hash_file('sha256', $path), 0, 12) : '0';
};
header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-store, private');
header('Vary: Cookie');
header('X-Robots-Tag: noindex, nofollow');
header('Referrer-Policy: no-referrer');
// media-src/font-src/worker-src: the document viewers of Revisar solicitudes (inline video/audio, PDF.js fonts and worker).
// frame-src 'self': la vista OpencriptG muestra el programa (/admin/opencriptg/, solo administradores) en un iframe del mismo origen.
header("Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self'; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
?>
<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="robots" content="noindex,nofollow">
  <title>Administración · Hashcod Codespace</title>
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/components/admin-dashboard.bundle.css?v=<?= htmlspecialchars($version('admin-dashboard.bundle.css'), ENT_QUOTES) ?>">
</head>
<body>
  <div id="hashcodAdminRoot"></div>
  <noscript>Esta página necesita JavaScript.</noscript>
  <script src="/components/admin-dashboard.bundle.js?v=<?= htmlspecialchars($version('admin-dashboard.bundle.js'), ENT_QUOTES) ?>"></script>
</body>
</html>
