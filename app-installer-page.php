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
      <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M7 1.5A2.5 2.5 0 0 0 4.5 4v16A2.5 2.5 0 0 0 7 22.5h10a2.5 2.5 0 0 0 2.5-2.5v-6.75a.75.75 0 0 0-1.5 0V18H6V5h11v1.75a.75.75 0 0 0 1.5 0V4A2.5 2.5 0 0 0 17 1.5H7Zm2.5 18a1 1 0 0 1 1-1h3a1 1 0 1 1 0 2h-3a1 1 0 0 1-1-1ZM17.25 2a.75.75 0 0 1 .75.75v4.19l1.22-1.22a.75.75 0 1 1 1.06 1.06l-2.5 2.5a.75.75 0 0 1-1.06 0l-2.5-2.5a.75.75 0 1 1 1.06-1.06l1.22 1.22V2.75a.75.75 0 0 1 .75-.75Z"/></svg>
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
