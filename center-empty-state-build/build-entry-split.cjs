#!/usr/bin/env node
// Builds the start-screen React island (entry.jsx) in three pieces (docs/PERFORMANCE.md):
//
//   1. components/center-empty-state/  entry-<hash>.js plus chunk-<hash>.js files (ES modules, code splitting). Each tool
//      that entry.jsx loads with lazyTool() lands in its own chunk and is downloaded the first time it is opened, so the
//      first screen no longer carries every tool (5.5 MB before, about 1.4 MB now). Names carry a content hash, so Caddy
//      lets browsers keep them (Cache-Control immutable).
//   2. components/center-empty-state.bundle.js  a tiny classic script that imports (1). The page keeps loading this same
//      file with the same <script defer> tag, so nothing changes in the PHP templates.
//   3. components/center-empty-state.bundle.css  exactly the stylesheet the single bundle produced before (same esbuild
//      run as before), so every tool keeps its look, including the ones that now load later.
//
// It also leaves dist/center-empty-state.iife.js, the whole island as one classic script (the previous bundle), for the
// jsdom tests that evaluate it directly (tests/e2e/*.js). dist/ is not committed.
'use strict';

const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const here = __dirname;
const components = path.resolve(here, '..', 'components');
const splitDir = path.join(components, 'center-empty-state');
const distDir = path.join(here, 'dist');

const shared = {
  absWorkingDir: here,
  entryPoints: ['entry.jsx'],
  bundle: true,
  minify: true,
  target: 'es2020',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  external: ['/assets/*', '/components/markdown/*'],
  logLevel: 'warning',
};

// The single-file build reads the sources with the tools imported statically again, exactly as before they were made
// lazy, so its module order, and therefore the order of the rules in center-empty-state.bundle.css, is the one the
// platform has always had. (A dynamic import moves a module's CSS to the end of the file, which could change which rule wins.)
const restoreStaticImports = {
  name: 'restore-static-imports',
  setup(build) {
    build.onLoad({ filter: /[\\/](entry\.jsx|hashcod-command\.js)$/ }, async args => {
      let source = await fs.promises.readFile(args.path, 'utf8');
      if (args.path.endsWith('entry.jsx')) {
        source = source.replace(/^const (\w+) = lazyTool\(\(\) => import\((['"])([^'"]+)\2\)\);/gm, 'import $1 from $2$3$2;');
      } else {
        source = source.replace(
          "connection = await (await import('./markdown-store.js')).openMarkdownStore(ownerId, { signal });",
          'connection = await openMarkdownStore(ownerId, { signal });',
        );
        // Back on line 2, where it was.
        const firstLineEnd = source.indexOf('\n') + 1;
        source = source.slice(0, firstLineEnd) + "import { openMarkdownStore } from './markdown-store.js';\n" + source.slice(firstLineEnd);
      }
      return { contents: source, loader: args.path.endsWith('.jsx') ? 'jsx' : 'js', resolveDir: path.dirname(args.path) };
    });
  },
};

async function main() {
  // (3) and the test bundle: the previous single-file build, unchanged.
  fs.rmSync(distDir, { recursive: true, force: true });
  await esbuild.build({ ...shared, format: 'iife', outfile: path.join(distDir, 'center-empty-state.iife.js'), plugins: [restoreStaticImports] });
  fs.copyFileSync(path.join(distDir, 'center-empty-state.iife.css'), path.join(components, 'center-empty-state.bundle.css'));

  // (1) the split modules. The stylesheet already comes from (3), so the CSS files of this run are dropped.
  fs.rmSync(splitDir, { recursive: true, force: true });
  const result = await esbuild.build({
    ...shared,
    format: 'esm',
    splitting: true,
    outdir: splitDir,
    entryNames: '[name]-[hash]',
    chunkNames: 'chunk-[hash]',
    metafile: true,
  });
  let entryFile = '';
  for (const [file, output] of Object.entries(result.metafile.outputs)) {
    const absolute = path.resolve(here, file);
    if (absolute.endsWith('.css')) {
      fs.rmSync(absolute, { force: true });
      continue;
    }
    if (output.entryPoint === 'entry.jsx' && absolute.endsWith('.js')) entryFile = path.basename(absolute);
  }
  if (!/^entry-[A-Z0-9]+\.js$/.test(entryFile)) throw new Error('split build produced no entry module');

  // (2) the loader. It resolves the module next to its own URL, so it works under /l8/ and on local installs too.
  const loader = `/* Hashcod start screen (center-empty-state-build/build-entry-split.cjs). Loads the split modules in
   center-empty-state/; each tool is fetched the first time it is opened. Generated file: do not edit. */
(function () {
  var self = document.currentScript;
  var url = new URL(${JSON.stringify('center-empty-state/' + entryFile)}, (self && self.src) || location.href);
  import(url.href).catch(function (error) {
    console.error("[hashcod] the start screen could not load", error);
  });
})();
`;
  fs.writeFileSync(path.join(components, 'center-empty-state.bundle.js'), loader);

  const files = fs.readdirSync(splitDir);
  const bytes = files.reduce((sum, name) => sum + fs.statSync(path.join(splitDir, name)).size, 0);
  console.log(`center-empty-state: ${entryFile} + ${files.length - 1} chunks (${(bytes / 1048576).toFixed(1)} MB in all)`);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
