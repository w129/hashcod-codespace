<?php
declare(strict_types=1);

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if (!in_array($method, ['GET', 'HEAD'], true)) {
    http_response_code(405);
    header('Allow: GET, HEAD');
    return;
}
if (getenv('HASHCOD_JUPYTER_OPEN') !== '1') {
    require_once __DIR__ . '/platform-period-lib.php';
    platformPeriodGuard(false);
    require_once __DIR__ . '/account-addons-lib.php';
    accountAddonGuard('jupyter');
}

$nonce = htmlspecialchars(securityCspNonce(), ENT_QUOTES, 'UTF-8');
header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-store, private');
header('Referrer-Policy: no-referrer');
header('X-Robots-Tag: noindex, nofollow');
header("Content-Security-Policy: default-src 'none'; script-src 'nonce-$nonce'; style-src 'nonce-$nonce'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
if ($method === 'HEAD') return;
?>
<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>JSON de OpencriptG · Hashcod Codespace</title>
<style nonce="<?= $nonce ?>">
  :root{color-scheme:light dark}
  body{font:15px system-ui,sans-serif;margin:0;padding:24px;background:Canvas;color:CanvasText}
  main{max-width:920px;margin:5vh auto;border:1px solid GrayText;border-radius:10px;overflow:hidden}
  header,section{padding:16px}
  header{display:flex;align-items:center;gap:12px;flex-wrap:wrap;background:ButtonFace}
  h1{font-size:16px;margin:0}
  code,pre{overflow-wrap:anywhere}
  pre{white-space:pre-wrap;padding:12px;border:1px solid GrayText;border-radius:6px}
  summary{cursor:pointer}
</style>
</head>
<body>
<main>
  <header><strong>GET</strong><h1>JSON de OpencriptG</h1><code id="url"></code></header>
  <section>
    <p id="status" role="status">Buscando vista temporal…</p>
    <details id="response" hidden><summary>Mostrar respuesta JSON</summary><pre id="json"></pre></details>
  </section>
</main>
<script nonce="<?= $nonce ?>">
  (() => {
    const id = location.hash.slice(1);
    document.getElementById('url').textContent = location.origin + location.pathname;
    const status = document.getElementById('status');
    const missing = 'Esta vista caducó o pertenece a otro navegador. Vuelve a lanzarla desde OpencriptG.';
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) {
      status.textContent = missing;
      return;
    }
    try {
      const key = 'hashcod:opencriptg:preview:' + id;
      const saved = localStorage.getItem(key);
      const separator = saved?.indexOf('\n') ?? -1;
      const expires = Number(saved?.slice(0, separator));
      if (separator < 1 || !Number.isFinite(expires) || expires <= Date.now()) {
        localStorage.removeItem(key);
        status.textContent = missing;
        return;
      }
      document.getElementById('url').textContent = location.href;
      const response = document.getElementById('response');
      const json = document.getElementById('json');
      json.textContent = saved.slice(separator + 1);
      response.hidden = false;
      status.textContent = 'Vista temporal en este navegador.';
      setTimeout(() => {
        json.textContent = '';
        response.hidden = true;
        status.textContent = missing;
        try { localStorage.removeItem(key); } catch { /* storage unavailable */ }
      }, Math.min(expires - Date.now(), 15 * 60_000));
    } catch {
      status.textContent = 'El navegador no pudo acceder a la vista temporal.';
    }
  })();
</script>
</body>
</html>
