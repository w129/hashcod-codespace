<?php
declare(strict_types=1);
require_once __DIR__ . '/hatch-diff-lib.php';

// Renders a shared Hatch Command tablet at its public slug (https://<host>/<slug>). Read-only, no
// account needed, no JS required to view it — a diff between the tablet's starting template and the
// code as it was when shared, same rows/coloring as the in-app DiffViewer (DiffViewer.jsx).
function hatchSharePageHtml(array $share): string {
    $filename = htmlspecialchars((string)($share['filename'] ?? 'code.txt'), ENT_QUOTES, 'UTF-8');
    $label = htmlspecialchars((string)($share['label'] ?? $filename), ENT_QUOTES, 'UTF-8');
    $createdAt = htmlspecialchars((string)($share['createdAt'] ?? ''), ENT_QUOTES, 'UTF-8');
    $newCode = (string)($share['code'] ?? '');
    $oldCode = (string)($share['oldCode'] ?? $newCode);

    $rows = hatchDiffLines($oldCode, $newCode);
    $stats = hatchDiffStats($rows);

    $lines = '';
    foreach ($rows as $row) {
        $type = $row['type'];
        $marker = $type === 'add' ? '+' : ($type === 'remove' ? '-' : ' ');
        $text = htmlspecialchars($row['text'] === '' ? "\u{00A0}" : $row['text'], ENT_QUOTES, 'UTF-8');
        $oldLine = $row['oldLine'] !== null ? (string)$row['oldLine'] : '';
        $newLine = $row['newLine'] !== null ? (string)$row['newLine'] : '';
        $lines .= "<div class=\"hdv-line hdv-line--{$type}\">"
            . "<span class=\"hdv-gutter hdv-gutter--old\">{$oldLine}</span>"
            . "<span class=\"hdv-gutter hdv-gutter--new\">{$newLine}</span>"
            . "<span class=\"hdv-marker\">{$marker}</span>"
            . "<span class=\"hdv-text\">{$text}</span>"
            . "</div>";
    }
    $statsHtml = $stats['added'] > 0 || $stats['removed'] > 0
        ? ($stats['added'] > 0 ? "<span class=\"hdv-stat hdv-stat--add\">+{$stats['added']}</span>" : '')
          . ($stats['removed'] > 0 ? "<span class=\"hdv-stat hdv-stat--remove\">-{$stats['removed']}</span>" : '')
        : '<span class="hdv-stat hdv-stat--same">Sin cambios</span>';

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
  .shell { width: 100%; max-width: 820px; }
  .brand { display: flex; align-items: center; gap: 8px; margin-bottom: 18px; font-weight: 600; font-size: 14px; color: #525252; text-decoration: none; }
  .brand:hover { color: #0a0a0a; }
  .hdv-shell { border: 1px solid rgba(15,23,42,0.1); border-radius: 14px; overflow: hidden; background: #fff; box-shadow: 0 1px 2px rgba(0,0,0,.04); }
  .hdv-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 16px; background: #f8fafc; border-bottom: 1px solid rgba(15,23,42,0.08); }
  .hdv-titles { min-width: 0; display: flex; align-items: center; gap: 8px; overflow: hidden; }
  .hdv-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 500 13px/1.3 "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace; color: #334155; }
  .hdv-meta { flex: none; font-size: 11px; color: #94a3b8; }
  .hdv-stats { flex: none; display: flex; gap: 6px; }
  .hdv-stat { font: 600 11px/1 "SFMono-Regular", Consolas, Menlo, monospace; padding: 3px 7px; border-radius: 999px; }
  .hdv-stat--add { color: #15803d; background: rgba(34,197,94,0.14); }
  .hdv-stat--remove { color: #b42318; background: rgba(239,68,68,0.12); }
  .hdv-stat--same { color: #64748b; background: rgba(100,116,139,0.1); }
  .hdv-body { margin: 0; padding: 0; overflow: auto; font: 500 12.5px/1.58 "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace; tab-size: 2; }
  .hdv-line { display: flex; align-items: stretch; white-space: pre; }
  .hdv-line--unchanged { background: #fff; color: #24292f; }
  .hdv-line--add { background: rgba(34,197,94,0.12); color: #0f5132; }
  .hdv-line--remove { background: rgba(239,68,68,0.1); color: #7a1f1f; }
  .hdv-gutter { flex: none; width: 42px; padding: 0 6px; text-align: right; color: #94a3b8; user-select: none; border-right: 1px solid rgba(15,23,42,0.06); }
  .hdv-line--add .hdv-gutter { border-right-color: rgba(34,197,94,0.18); }
  .hdv-line--remove .hdv-gutter { border-right-color: rgba(239,68,68,0.16); }
  .hdv-marker { flex: none; width: 18px; text-align: center; font-weight: 700; user-select: none; }
  .hdv-line--add .hdv-marker { color: #15803d; }
  .hdv-line--remove .hdv-marker { color: #b42318; }
  .hdv-text { flex: 1 1 auto; min-width: 0; padding: 0 10px 0 2px; overflow-wrap: anywhere; white-space: pre-wrap; }
  .footer { margin-top: 18px; font-size: 12px; color: #a3a3a3; text-align: center; }
</style>
</head>
<body>
<div class="shell">
  <a class="brand" href="/">Hashcod Codespace</a>
  <div class="hdv-shell">
    <div class="hdv-header">
      <div class="hdv-titles"><span class="hdv-title">{$filename}</span><span class="hdv-meta">{$createdAt}</span></div>
      <div class="hdv-stats">{$statsHtml}</div>
    </div>
    <div class="hdv-body">{$lines}</div>
  </div>
  <p class="footer">Compartido desde Hashcod Command. Esto es una instantánea del código al momento de compartirlo.</p>
</div>
</body>
</html>
HTML;
}
