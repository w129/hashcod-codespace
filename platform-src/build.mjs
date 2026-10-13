// Compila src/index.ts -> ../components/platform-tools.js (salida versionada en git: el servidor y el
// instalador de escritorio sirven el archivo tal cual, sin paso de build en el despliegue).
// `--check` falla si el archivo commiteado no coincide con las fuentes.
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const outFile = resolve(here, '../components/platform-tools.js');
const banner = '/* Generado desde platform-src/ (TypeScript). No editar a mano: cd platform-src && npm run build */\n';

const result = await build({
  entryPoints: [resolve(here, 'src/index.ts')],
  bundle: true, format: 'iife', target: 'es2020', minify: false, legalComments: 'none',
  write: false, banner: { js: banner }, logLevel: 'error',
});
const code = result.outputFiles[0].text;

if (process.argv.includes('--check')) {
  let current = '';
  try { current = readFileSync(outFile, 'utf8'); } catch { /* falta */ }
  if (current !== code) { console.error('components/platform-tools.js no coincide con platform-src. Ejecuta: cd platform-src && npm run build'); process.exit(1); }
  console.log('platform-tools.js al día');
} else {
  writeFileSync(outFile, code);
  console.log('escrito', outFile, code.length, 'bytes');
}
