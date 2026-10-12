// Builds the PI-style workspace app to ../apps/pi/ (served by pi-app.php at /apps/pi/):
//   1. Tailwind 4 compiles vendor/pi-desktop/styles/globals.css (PI-Desktop's own stylesheet entry, unmodified) + our sources' utilities,
//   2. esbuild bundles src/main.jsx.  Usage: PI_BASE=/apps/pi/ node build.mjs [outDir]
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, process.argv[2] || '../apps/pi');
const base = process.env.PI_BASE || '/apps/pi/';
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'assets'), { recursive: true });

execFileSync(path.join(here, 'node_modules/.bin/tailwindcss'), ['-i', path.join(here, 'vendor/pi-desktop/styles/globals.css'), '-o', path.join(out, 'assets/app.css'), '--minify'], { cwd: here, stdio: 'inherit' });
await build({
  entryPoints: [path.join(here, 'src/main.jsx')], bundle: true, minify: true, format: 'iife', target: 'es2022', jsx: 'automatic', outfile: path.join(out, 'assets/app.js'),
  define: { 'process.env.NODE_ENV': '"production"' }, loader: { '.png': 'file', '.gif': 'file', '.svg': 'file', '.webp': 'file' }, assetNames: '[name]-[hash]', publicPath: base + 'assets/',
  logLevel: 'warning',
});
// content-hashed names: /assets/ is served immutable (drawdb-app.php), so a changed build must change its URLs
const hashed = name => { const file = path.join(out, 'assets', name), data = fs.readFileSync(file), [stem, ext] = [name.replace(/\.[^.]+$/, ''), name.replace(/^.*(\.[^.]+)$/, '$1')]; const next = `${stem}-${crypto.createHash('sha1').update(data).digest('hex').slice(0, 10)}${ext}`; fs.renameSync(file, path.join(out, 'assets', next)); return next; };
const cssName = hashed('app.css'), jsName = hashed('app.js');
fs.writeFileSync(path.join(out, 'index.html'), `<!doctype html>
<html lang="es" data-theme="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex" />
  <title>Espacio de agentes</title>
  <link rel="stylesheet" href="${base}assets/${cssName}" />
</head>
<body>
  <div id="root"></div>
  <script src="${base}assets/${jsName}"></script>
</body>
</html>
`);
fs.copyFileSync(path.join(here, 'vendor/pi-desktop/LICENSE'), path.join(out, 'LICENSE'));
fs.writeFileSync(path.join(out, 'NOTICE.txt'), 'The look of this app (assets/app.css and its design) comes from PI-Desktop (https://github.com/vastsa/PI-Desktop), licensed under the GNU LGPL-3.0 (LICENSE). The source of this build is offered at /apps/pi/source.tar.gz.\n');
console.log('pi-workspace built to', out);
