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
  *, *::before, *::after { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px;
    font: 16px/1.5 -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, sans-serif; background: #f8fafc; color: #171717; }
  .card { max-width: 580px; width: 100%; background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 28px 24px; }
  .mark { width: 48px; height: 48px; margin: 0 auto 16px; display: block; object-fit: contain; }
  h1 { font-size: 19px; margin: 0 0 4px; text-align: center; }
  .lead { margin: 0 0 20px; color: #475569; font-size: 14px; text-align: center; }
  .app { display: flex; align-items: center; gap: 12px; padding: 14px; border: 1px solid #e2e8f0; border-radius: 12px; margin-bottom: 10px; }
  .app:last-child { margin-bottom: 0; }
  .app-info { flex: 1; min-width: 0; }
  .app-info strong { display: block; font-size: 14px; }
  .app-info span { display: block; font-size: 12px; color: #64748b; margin-top: 2px; }
  .app-dl { flex-shrink: 0; padding: 8px 14px; border-radius: 999px; background: #141413; color: #fff; text-decoration: none; font-size: 13px; font-weight: 600; }
  .app-icon { width: 38px; height: 38px; flex: none; }
  .app-dl:hover { background: #383838; }
  :focus-visible { outline: 3px solid #2369ab; outline-offset: 3px; }
  .windows { border-top: 1px solid #e2e8f0; margin-top: 22px; padding-top: 18px; }
  .windows h2 { margin: 0; font-size: 16px; }
  .windows p, .windows li { font-size: 13px; color: #475569; }
  .windows p { margin: 4px 0 12px; }
  .windows .app-dl { display: inline-block; }
  details { margin-top: 12px; font-size: 13px; }
  summary { color: #334155; cursor: pointer; font-weight: 600; }
  ol { padding-left: 20px; }
  li + li { margin-top: 5px; }
  @media(max-width: 480px) {
    body { padding: 14px; }
    .card { padding: 22px 16px; }
    .app { gap: 8px; padding: 10px; }
    .app-dl { padding: 8px 10px; }
  }
  .empty { text-align: center; color: #64748b; font-size: 14px; padding: 12px 0; }
</style>
</head>
<body>
  <main class="card">
    <img class="mark" src="/assets/apkstart/icon.png" alt="" width="48" height="48">
    <h1>Instalador de APK</h1>
    <p class="lead">Descarga una aplicación para Android o ábrela en tu PC con ApkStart.</p>
    <?php if (empty(APP_INSTALLER_APPS)): ?>
      <p class="empty">Todavía no hay apps publicadas acá.</p>
    <?php else: foreach (APP_INSTALLER_APPS as $app): ?>
      <div class="app">
        <?php if (isset($app['icon'])): ?><img class="app-icon" src="<?= htmlspecialchars($app['icon'], ENT_QUOTES) ?>" width="38" height="38" alt=""><?php endif; ?>
        <div class="app-info">
          <strong><?= htmlspecialchars($app['name'], ENT_QUOTES) ?></strong>
          <span><?= htmlspecialchars($app['description'], ENT_QUOTES) ?></span>
        </div>
        <a class="app-dl" href="/instalador-apk/descargar?app=<?= urlencode($app['id']) ?>" aria-label="Descargar <?= htmlspecialchars($app['name'], ENT_QUOTES) ?> para Android">Descargar</a>
      </div>
    <?php endforeach; endif; ?>
    <details>
      <summary>Cómo instalar una aplicación en Android</summary>
      <ol>
        <li>Descarga su APK y ábrelo desde la carpeta Descargas del teléfono.</li>
        <li>Si Android lo solicita, permite la instalación desde esa aplicación y pulsa <strong>Instalar</strong>.</li>
        <li>Pulsa <strong>Abrir</strong> para iniciar la aplicación.</li>
      </ol>
    </details>
    <section class="windows" aria-labelledby="apk-windows-title">
      <h2 id="apk-windows-title">ApkStart para Windows</h2>
      <p>Ejecuta estas aplicaciones Android en Windows 10 u 11 de 64 bits. El instalador incluye el entorno Android (1,45 GB).</p>
      <a class="app-dl" href="https://github.com/RoutineMiku/apkstart/releases/download/v0.6.2/ApkStart-0.6.2-Setup.exe">Descargar ApkStart para Windows</a>
      <details>
        <summary>Cómo abrir un APK en Windows</summary>
        <ol>
          <li>Ejecuta <strong>ApkStart-0.6.2-Setup.exe</strong> y completa la instalación.</li>
          <li>Descarga el APK de la aplicación que quieras usar. En el Explorador de archivos, haz clic derecho en el archivo y elige <strong>Abrir con → ApkStart</strong>.</li>
          <li>Cuando termine la instalación, inicia la aplicación desde su acceso directo en el escritorio o el menú Inicio.</li>
        </ol>
      </details>
    </section>
  </main>
</body>
</html>
