<?php
declare(strict_types=1);
/**
 * What a phone lands on after scanning a TwinDesk pairing QR from the Toolbook panel. Public (no
 * platform-period/account gate) since the phone scanning it has no Hashcod session of its own yet —
 * the code itself is what ties this visit back to an account, and it reveals nothing about that account.
 *
 * The Android companion app does not exist yet (see twindesk-android/): today this page is honest about
 * that — it does not offer a download that would 404, and a future release only has to add the "Abrir
 * en la app" / download links here without changing the QR, the pairing code, or this route.
 */
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/twindesk-lib.php';

securityBootstrap('web');

$code = (string)($_SERVER['TWINDESK_PAIR_CODE'] ?? '');
$record = $code !== '' ? twindeskPairRead($code) : null;
$valid = $record !== null;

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
<title>TwinDesk · Hashcod Codespace</title>
<style>
  :root { color-scheme: light; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px;
    font: 16px/1.5 -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, sans-serif; background: #f8fafc; color: #171717; }
  .card { max-width: 420px; width: 100%; background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 28px 24px; text-align: center; }
  .mark { width: 48px; height: 48px; margin: 0 auto 16px; display: grid; place-items: center; border-radius: 12px; background: #141413; color: #fff; }
  h1 { font-size: 19px; margin: 0 0 8px; }
  p { margin: 0 0 12px; color: #475569; font-size: 14px; }
  .pill { display: inline-block; margin-top: 8px; padding: 6px 14px; border-radius: 999px; font-size: 13px; font-weight: 600; }
  .pill--ok { background: #dcfce7; color: #166534; }
  .pill--bad { background: #fee2e2; color: #991b1b; }
</style>
</head>
<body>
  <div class="card">
    <div class="mark" aria-hidden="true">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="m12 19.001 12-7.2V15.3l-12 7.2-12-7.2v-3.499zM24 9v1.099l-12 7.2-12-7.2V9l12-7.2zM12 5.299 9.471 6.816l2.571 1.543 2.529-1.517zm-7.084 4.25 2.571 1.543 2.611-1.567-2.571-1.543zM12 13.799l2.611-1.567-2.569-1.542-2.611 1.567zm7.084-4.25-2.57-1.542-2.529 1.518 2.57 1.542 2.529-1.517Z"/></svg>
    </div>
    <?php if ($valid): ?>
      <h1>Conectar este teléfono</h1>
      <p>Este código es válido. La app de TwinDesk para Android todavía está en construcción — cuando esté lista, abrí este mismo enlace (o escaneá el código de nuevo) desde el teléfono y la instalación se completa sola, pidiéndote solo los permisos que Android exige.</p>
      <span class="pill pill--ok">Código activo</span>
    <?php else: ?>
      <h1>Código vencido</h1>
      <p>Este código de emparejamiento ya no es válido (duran unos minutos). Volvé a la pestaña «TwinDesk» en Hashcod Codespace y generá uno nuevo.</p>
      <span class="pill pill--bad">Expirado</span>
    <?php endif; ?>
  </div>
</body>
</html>
