import { build } from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const php = join(dirname(require.resolve('@php-wasm/web-8-3/package.json')), 'asyncify');
const out = 'labextension/static/web-preview';
await mkdir(join(out, '8_3_36'), { recursive: true });
await Promise.all([
  copyFile(join(php, 'php_8_3.js'), join(out, 'php-runtime.mjs')),
  copyFile(join(php, '8_3_36/php_8_3.wasm'), join(out, '8_3_36/php_8_3.wasm')),
  copyFile(join(php, '../LICENSE'), join(out, 'php-runtime-LICENSE.txt')),
  copyFile('preview-frame.html', join(out, 'frame.html')),
  build({
    entryPoints: { worker: 'preview-worker.mjs' },
    outdir: out, bundle: true, platform: 'browser', format: 'esm', splitting: true,
    outExtension: { '.js': '.mjs' }, external: ['./php-runtime.mjs', 'worker_threads'], minify: true, logLevel: 'warning'
  })
]);
