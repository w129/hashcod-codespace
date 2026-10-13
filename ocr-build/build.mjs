// Builds the OCR scanner to ../apps/ocr/ (served by ocr-app.php at /apps/ocr/).   usage: OCR_BASE=/apps/ocr/ node build.mjs [outDir]
// Tesseract (tesseract.js-core, Apache-2.0) and the language models are copied from node_modules into a versioned, immutable asset folder: the app never uses a CDN.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), require = createRequire(import.meta.url);
const out = path.resolve(here, process.argv[2] || '../apps/ocr');
const base = process.env.OCR_BASE || '/apps/ocr/';
const version = JSON.parse(fs.readFileSync(path.join(here, 'node_modules/tesseract.js/package.json'), 'utf8')).version;
const engineDir = `tesseract-${version}`, engineBase = `${base}assets/${engineDir}/`;
const LANGS = ['spa', 'eng', 'fra', 'deu', 'por', 'ita', 'ell', 'rus', 'ukr', 'chi_sim', 'chi_tra', 'jpn', 'kor', 'ara'];
const pdfjsVersion = JSON.parse(fs.readFileSync(path.join(here, 'node_modules/pdfjs-dist/package.json'), 'utf8')).version;
const pdfjsDir = `pdfjs-${pdfjsVersion}`, pdfjsBase = `${base}assets/${pdfjsDir}/`;

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'assets', engineDir, 'core'), { recursive: true });
fs.mkdirSync(path.join(out, 'assets', engineDir, 'lang'), { recursive: true });

// engine: the web worker, and the three LSTM cores (the worker loads the best one the browser supports: relaxed SIMD, SIMD or plain WebAssembly)
const dist = path.join(here, 'node_modules/tesseract.js/dist'), core = path.join(here, 'node_modules/tesseract.js-core');
fs.copyFileSync(path.join(dist, 'worker.min.js'), path.join(out, 'assets', engineDir, 'worker.min.js'));
for (const name of ['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js']) fs.copyFileSync(path.join(core, name), path.join(out, 'assets', engineDir, 'core', name));
// language models (tessdata_best, integer-quantised, gzip)
for (const lang of LANGS) {
  const src = path.join(here, 'node_modules/@tesseract.js-data', lang, '4.0.0_best_int', `${lang}.traineddata.gz`);
  if (!fs.existsSync(src)) throw new Error(`missing language data: ${src}`);
  fs.copyFileSync(src, path.join(out, 'assets', engineDir, 'lang', `${lang}.traineddata.gz`));
}

// pdf.js (Apache-2.0): worker, character maps, standard fonts and wasm decoders for reading existing PDFs, as versioned static files
{
  const src = path.join(here, 'node_modules/pdfjs-dist'), dest = path.join(out, 'assets', pdfjsDir);
  fs.mkdirSync(dest, { recursive: true });
  // the worker gets the same fallbacks as the page (see src/pdf-polyfill.js): Electron 37 lacks Uint8Array.toHex and Math.sumPrecise, which pdf.js 6 calls
  fs.writeFileSync(path.join(dest, 'worker.js'), fs.readFileSync(path.join(here, 'src/pdf-polyfill.js'), 'utf8') + '\n' + fs.readFileSync(path.join(src, 'build/pdf.worker.min.mjs'), 'utf8'));
  for (const name of ['cmaps', 'standard_fonts', 'wasm']) fs.cpSync(path.join(src, name), path.join(dest, name), { recursive: true });
  fs.copyFileSync(path.join(src, 'LICENSE'), path.join(dest, 'LICENSE'));
}

await build({
  entryPoints: [path.join(here, 'src/main.jsx')], bundle: true, minify: true, format: 'iife', target: 'es2022', jsx: 'automatic', outfile: path.join(out, 'assets/app.js'),
  define: { 'process.env.NODE_ENV': '"production"', __OCR_ASSETS__: JSON.stringify(engineBase), __OCR_PDFJS__: JSON.stringify(pdfjsBase), global: 'globalThis' }, loader: { '.css': 'css' }, logLevel: 'warning',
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
  <meta name="referrer" content="no-referrer" />
  <title>Escáner OCR</title>
  <link rel="stylesheet" href="${base}assets/${cssName}" />
</head>
<body>
  <div id="root"></div>
  <script src="${base}assets/${jsName}"></script>
</body>
</html>
`);
fs.copyFileSync(path.join(here, 'NOTICES.txt'), path.join(out, 'NOTICES.txt'));
for (const [from, to] of [['node_modules/tesseract.js/LICENSE.md', 'LICENSE-tesseract.js.txt'], ['node_modules/tesseract.js-core/LICENSE', 'LICENSE-tesseract.js-core.txt']]) { const p = path.join(here, from); if (fs.existsSync(p)) fs.copyFileSync(p, path.join(out, to)); }
console.log('ocr built to', out, `(engine ${engineDir}, ${LANGS.length} languages, ${pdfjsDir})`);
