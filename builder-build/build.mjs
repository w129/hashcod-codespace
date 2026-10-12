// Builds the visual builder to ../apps/builder/ (served by builder-app.php at /apps/builder/, behind a platform period) and the public review page to
// ../apps/builder-review/ (served at /builder-review/, the review link is its credential).   usage: BUILDER_BASE=/apps/builder/ node build.mjs [outDir]
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, process.argv[2] || '../apps/builder');
const base = process.env.BUILDER_BASE || '/apps/builder/';
const reviewOut = path.resolve(out, '../builder-review'), reviewBase = base.replace(/builder\/$/, 'builder-review/');

async function bundle({ entry, dir, publicBase, title }) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  await build({
    entryPoints: [path.join(here, entry)], bundle: true, minify: true, format: 'iife', target: 'es2022', jsx: 'automatic', outfile: path.join(dir, 'assets/app.js'),
    define: { 'process.env.NODE_ENV': '"production"' }, loader: { '.css': 'css' }, logLevel: 'warning',
  });
  fs.appendFileSync(path.join(dir, 'assets/app.css'), '');
  const hashed = name => { const file = path.join(dir, 'assets', name), data = fs.readFileSync(file), stem = name.replace(/\.[^.]+$/, ''), ext = name.replace(/^.*(\.[^.]+)$/, '$1'); const next = `${stem}-${crypto.createHash('sha1').update(data).digest('hex').slice(0, 10)}${ext}`; fs.renameSync(file, path.join(dir, 'assets', next)); return next; };
  const cssName = hashed('app.css'), jsName = hashed('app.js');
  fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex" />
  <meta name="referrer" content="no-referrer" />
  <title>${title}</title>
  <link rel="stylesheet" href="${publicBase}assets/${cssName}" />
</head>
<body>
  <div id="root"></div>
  <script src="${publicBase}assets/${jsName}"></script>
</body>
</html>
`);
  fs.copyFileSync(path.join(here, 'NOTICES.txt'), path.join(dir, 'NOTICES.txt'));
}

await bundle({ entry: 'src/main.jsx', dir: out, publicBase: base, title: 'Constructor visual' });
await bundle({ entry: 'src/review.jsx', dir: reviewOut, publicBase: reviewBase, title: 'Revisión de sitio' });

// CSP hash of the fixed site runtime (RUNTIME_JS in the shared document model): builder-app.php lets sandboxed test frames run exactly this inline script.
{
  const model = path.resolve(here, '../supabase/functions/hashcod-shared-cloud/builder-model.ts');
  const bundled = await build({ entryPoints: [model], bundle: true, write: false, format: 'cjs', target: 'es2022', logLevel: 'silent' });
  const mod = { exports: {} }; new Function('module', 'exports', bundled.outputFiles[0].text)(mod, mod.exports);
  if (typeof mod.exports.RUNTIME_JS !== 'string' || mod.exports.RUNTIME_JS.length < 500) throw new Error('RUNTIME_JS missing from the document model');
  fs.writeFileSync(path.join(out, 'runtime.sha256'), crypto.createHash('sha256').update(mod.exports.RUNTIME_JS, 'utf8').digest('base64') + '\n');
}
console.log('builder built to', out, 'and review page to', reviewOut);
