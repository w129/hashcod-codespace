<?php
declare(strict_types=1);

// Renders a shared Hatch Command tablet at its public slug (https://<host>/<slug>). Read-only, no
// account needed, no JS required to view it — a snapshot of the code as it was when shared.
function hatchSharePageHtml(array $share): string {
    $filename = htmlspecialchars((string)($share['filename'] ?? 'code.txt'), ENT_QUOTES, 'UTF-8');
    $label = htmlspecialchars((string)($share['label'] ?? $filename), ENT_QUOTES, 'UTF-8');
    $code = htmlspecialchars((string)($share['code'] ?? ''), ENT_QUOTES, 'UTF-8');
    $createdAt = htmlspecialchars((string)($share['createdAt'] ?? ''), ENT_QUOTES, 'UTF-8');
    return <<<HTML
<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>{$label} · Hashcod Codespace</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100dvh; background: #f4f4f1; color: #0a0a0a; font: 15px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif; display: flex; flex-direction: column; align-items: center; padding: 40px 16px 60px; }
  .shell { width: 100%; max-width: 760px; }
  .brand { display: flex; align-items: center; gap: 8px; margin-bottom: 18px; font-weight: 600; font-size: 14px; color: #525252; text-decoration: none; }
  .brand:hover { color: #0a0a0a; }
  .card { border: 1px solid rgba(15,23,42,0.1); border-radius: 14px; overflow: hidden; background: #fff; box-shadow: 0 1px 2px rgba(0,0,0,.04); }
  .head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 16px; background: #f8fafc; border-bottom: 1px solid rgba(15,23,42,0.08); }
  .head .file { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; font-weight: 500; color: #334155; }
  .head .meta { flex: none; font-size: 11px; color: #94a3b8; }
  pre { margin: 0; padding: 18px; overflow: auto; tab-size: 2; font: 500 13px/1.6 "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace; color: #24292f; }
  .footer { margin-top: 18px; font-size: 12px; color: #a3a3a3; text-align: center; }
</style>
</head>
<body>
<div class="shell">
  <a class="brand" href="/">Hashcod Codespace</a>
  <div class="card">
    <div class="head"><span class="file">{$filename}</span><span class="meta">{$createdAt}</span></div>
    <pre><code>{$code}</code></pre>
  </div>
  <p class="footer">Compartido desde Hashcod Command. Esto es una instantánea del código al momento de compartirlo.</p>
</div>
</body>
</html>
HTML;
}
