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
  .shell { position: relative; z-index: 1; width: 100%; max-width: 820px; }
  .brand-mark { width: 28px; height: 28px; flex: none; color: #0a0a0a; }
  .code-backdrop { position: fixed; inset: 0; overflow: hidden; pointer-events: none; user-select: none; color: #171717; }
  .code-symbols { position: absolute; width: 0; height: 0; overflow: hidden; }
  .code-pixel { position: absolute; left: var(--x); top: var(--y); width: var(--size); height: var(--size); opacity: .065; shape-rendering: crispEdges; animation: code-drift var(--duration, 28s) ease-in-out var(--delay, 0s) infinite alternate; }
  @keyframes code-drift { from { transform: translate3d(-10px, 12px, 0) rotate(-5deg); } to { transform: translate3d(18px, -22px, 0) rotate(6deg); } }
  @media (prefers-reduced-motion: reduce) { .code-pixel { animation: none; } }
  @media (max-width: 600px) { .code-pixel { opacity: .045; } }
  @media print { .code-backdrop { display: none; } }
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
<div class="code-backdrop" aria-hidden="true" inert>
  <svg class="code-symbols" xmlns="http://www.w3.org/2000/svg" focusable="false"><defs>
    <symbol id="pixel-code" viewBox="0 0 32 32"><path fill="currentColor" d="M10 6h4v4h-4v4H6v4h4v4h4v4h-4v-4H6v-4H2v-4h4v-4h4V6Zm8 0h4v4h4v4h4v4h-4v4h-4v4h-4v-4h4v-4h4v-4h-4v-4h-4V6Z"/></symbol>
    <symbol id="pixel-braces" viewBox="0 0 32 32"><path fill="currentColor" d="M10 2h4v4h-4v8H6v4h4v8h4v4h-4v-4H6v-8H2v-4h4V6h4V2Zm8 0h4v4h4v8h4v4h-4v8h-4v4h-4v-4h4v-8h4v-4h-4V6h-4V2Z"/></symbol>
    <symbol id="pixel-terminal" viewBox="0 0 32 32"><path fill="currentColor" fill-rule="evenodd" d="M2 4h28v24H2V4Zm4 4v16h20V8H6Z"/><path fill="currentColor" d="M8 10h4v4h4v4h-4v4H8v-4h4v-4H8v-4Zm10 8h6v4h-6v-4Z"/></symbol>
    <symbol id="pixel-file" viewBox="0 0 32 32"><path fill="currentColor" fill-rule="evenodd" d="M6 2h14v4h4v4h4v20H6V2Zm4 4v20h14V14H16V6h-6Zm10 4h4v4h-4v-4Z"/><path fill="currentColor" d="M12 16h8v4h-8v-4Zm0 6h8v2h-8v-2Z"/></symbol>
  </defs></svg>
  <svg class="code-pixel" style="--x:5%;--y:8%;--size:76px;--duration:29s;--delay:-8s" focusable="false"><use href="#pixel-code"/></svg>
  <svg class="code-pixel" style="--x:26%;--y:3%;--size:52px;--duration:33s;--delay:-16s" focusable="false"><use href="#pixel-braces"/></svg>
  <svg class="code-pixel" style="--x:67%;--y:6%;--size:60px;--duration:27s;--delay:-4s" focusable="false"><use href="#pixel-terminal"/></svg>
  <svg class="code-pixel" style="--x:89%;--y:16%;--size:82px;--duration:36s;--delay:-22s" focusable="false"><use href="#pixel-file"/></svg>
  <svg class="code-pixel" style="--x:13%;--y:32%;--size:62px;--duration:31s;--delay:-12s" focusable="false"><use href="#pixel-terminal"/></svg>
  <svg class="code-pixel" style="--x:47%;--y:27%;--size:72px;--duration:26s;--delay:-17s" focusable="false"><use href="#pixel-code"/></svg>
  <svg class="code-pixel" style="--x:80%;--y:43%;--size:64px;--duration:35s;--delay:-6s" focusable="false"><use href="#pixel-braces"/></svg>
  <svg class="code-pixel" style="--x:3%;--y:62%;--size:88px;--duration:34s;--delay:-19s" focusable="false"><use href="#pixel-file"/></svg>
  <svg class="code-pixel" style="--x:30%;--y:58%;--size:54px;--duration:30s;--delay:-3s" focusable="false"><use href="#pixel-braces"/></svg>
  <svg class="code-pixel" style="--x:62%;--y:70%;--size:78px;--duration:32s;--delay:-23s" focusable="false"><use href="#pixel-terminal"/></svg>
  <svg class="code-pixel" style="--x:88%;--y:80%;--size:72px;--duration:28s;--delay:-11s" focusable="false"><use href="#pixel-code"/></svg>
  <svg class="code-pixel" style="--x:18%;--y:88%;--size:58px;--duration:37s;--delay:-15s" focusable="false"><use href="#pixel-code"/></svg>
  <svg class="code-pixel" style="--x:38%;--y:81%;--size:68px;--duration:32s;--delay:-9s" focusable="false"><use href="#pixel-file"/></svg>
  <svg class="code-pixel" style="--x:91%;--y:59%;--size:50px;--duration:30s;--delay:-20s" focusable="false"><use href="#pixel-terminal"/></svg>
  <svg class="code-pixel" style="--x:57%;--y:45%;--size:52px;--duration:36s;--delay:-13s" focusable="false"><use href="#pixel-file"/></svg>
  <svg class="code-pixel" style="--x:72%;--y:90%;--size:54px;--duration:29s;--delay:-5s" focusable="false"><use href="#pixel-braces"/></svg>
</div>
<div class="shell">
  <a class="brand" href="/">
    <!-- Same official favicon geometry as NabyMark, without a background tile. -->
    <svg class="brand-mark" viewBox="0 0 512 512" width="28" height="28" fill="none" aria-hidden="true" focusable="false">
      <path d="M128 344H80C60.118 344 44 327.882 44 308V104C44 84.118 60.118 68 80 68H432C451.882 68 468 84.118 468 104V308C468 327.882 451.882 344 432 344H384" stroke="currentColor" stroke-width="34" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M247.5 278.5C251.2 272.1 260.8 272.1 264.5 278.5L380.5 448.2C384.5 454.9 379.7 460 372 460H140C132.3 460 127.5 454.9 131.5 448.2L247.5 278.5Z" fill="currentColor"/>
    </svg>
    <span>Hashcod Codespace</span>
  </a>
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

