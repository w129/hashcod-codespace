// Builds the visual builder app to ../apps/builder/ (served by builder-app.php at /apps/builder/).   usage: BUILDER_BASE=/apps/builder/ node build.mjs [outDir]
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, process.argv[2] || '../apps/builder');
const base = process.env.BUILDER_BASE || '/apps/builder/';
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'assets'), { recursive: true });
await build({
  entryPoints: [path.join(here, 'src/main.jsx')], bundle: true, minify: true, format: 'iife', target: 'es2022', jsx: 'automatic', outfile: path.join(out, 'assets/app.js'),
  define: { 'process.env.NODE_ENV': '"production"' }, loader: { '.css': 'css' }, logLevel: 'warning',
});
fs.appendFileSync(path.join(out, 'assets/app.css'), '');
const hashed = name => { const file = path.join(out, 'assets', name), data = fs.readFileSync(file), stem = name.replace(/\.[^.]+$/, ''), ext = name.replace(/^.*(\.[^.]+)$/, '$1'); const next = `${stem}-${crypto.createHash('sha1').update(data).digest('hex').slice(0, 10)}${ext}`; fs.renameSync(file, path.join(out, 'assets', next)); return next; };
const cssName = hashed('app.css'), jsName = hashed('app.js');
fs.writeFileSync(path.join(out, 'index.html'), `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex" />
  <title>Constructor visual</title>
  <link rel="stylesheet" href="${base}assets/${cssName}" />
</head>
<body>
  <div id="root"></div>
  <script src="${base}assets/${jsName}"></script>
</body>
</html>
`);
fs.copyFileSync(path.join(here, 'NOTICES.txt'), path.join(out, 'NOTICES.txt'));
console.log('builder built to', out);
