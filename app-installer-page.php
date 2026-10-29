<?php
declare(strict_types=1);
/**
 * What a phone lands on after scanning the "Instalador APK" QR, or opening /instalador-apk
 * directly: a plain list of this platform's own Android apps, each with a real download link.
 * Public by design — a visitor needs no account to install an app, same reasoning as
 * twindesk-pair-page.php.
 */
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/app-installer-lib.php';
require_once __DIR__ . '/hashcod-shared-cloud.php';

securityBootstrap('web');

header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-store, private');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: strict-origin-when-cross-origin');
header("Content-Security-Policy: default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
?><!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Instalador APK · Hashcod Codespace</title>
<style>
  :root { color-scheme: light; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px;
    font: 16px/1.5 -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, sans-serif; background: #f8fafc; color: #171717; }
  .card { max-width: 420px; width: 100%; background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 28px 24px; }
  .mark { width: 48px; height: 48px; margin: 0 auto 16px; display: grid; place-items: center; border-radius: 12px; background: #141413; color: #fff; }
  h1 { font-size: 19px; margin: 0 0 4px; text-align: center; }
  .lead { margin: 0 0 20px; color: #475569; font-size: 14px; text-align: center; }
  .app { display: flex; align-items: center; gap: 12px; padding: 14px; border: 1px solid #e2e8f0; border-radius: 12px; margin-bottom: 10px; }
  .app:last-child { margin-bottom: 0; }
  .app-info { flex: 1; min-width: 0; }
  .app-info strong { display: block; font-size: 14px; }
  .app-info span { display: block; font-size: 12px; color: #64748b; margin-top: 2px; }
  .app-dl { flex-shrink: 0; padding: 8px 14px; border-radius: 999px; background: #141413; color: #fff; text-decoration: none; font-size: 13px; font-weight: 600; }
  .empty { text-align: center; color: #64748b; font-size: 14px; padding: 12px 0; }
</style>
</head>
<body>
  <div class="card">
    <div class="mark" aria-hidden="true">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M14 7.015V.474a7 7 0 0 1 2.465 1.59l3.484 3.486a6.95 6.95 0 0 1 1.591 2.464H15c-.552 0-1-.449-1-1Zm7.976 3H15c-1.654 0-3-1.346-3-3V.038c-.161-.011-.322-.024-.485-.024H7a5.007 5.007 0 0 0-5 5.001v14c0 2.757 2.243 5 5 5h10c2.757 0 5-2.243 5-5V10.5c0-.163-.013-.324-.024-.485m-6.269 8.506-1.613 1.614c-.577.577-1.336.866-2.094.866s-1.517-.289-2.094-.866l-1.613-1.614a.999.999 0 1 1 1.414-1.414L11 18.4v-4.398a1 1 0 1 1 2 0V18.4l1.293-1.293a.999.999 0 1 1 1.414 1.414"/></svg>
    </div>
    <h1>Apps de Hashcod Codespace</h1>
    <p class="lead">Instalá estas apps en tu teléfono. Android puede pedirte permitir "instalar apps desconocidas" la primera vez.</p>
    <?php if (empty(APP_INSTALLER_APPS)): ?>
      <p class="empty">Todavía no hay apps publicadas acá.</p>
    <?php else: foreach (APP_INSTALLER_APPS as $app): ?>
      <div class="app">
        <div class="app-info">
          <strong><?= htmlspecialchars($app['name'], ENT_QUOTES) ?></strong>
          <span><?= htmlspecialchars($app['description'], ENT_QUOTES) ?></span>
        </div>
        <a class="app-dl" href="/instalador-apk/descargar?app=<?= urlencode($app['id']) ?>">Descargar</a>
      </div>
    <?php endforeach; endif; ?>
  </div>
</body>
</html>
