const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const destination = path.join(__dirname, '../components/markdown');
fs.mkdirSync(destination, { recursive: true });
esbuild.buildSync({ entryPoints: [path.join(__dirname, 'markdown-highlight-worker.js')], bundle: true, minify: true, format: 'esm', target: 'es2020', outfile: path.join(destination, 'markdown-highlight-worker.js'), define: { 'process.env.NODE_ENV': '"production"' } });
for (const name of ['PRISM-LICENSE', 'PRISM-REACT-RENDERER-LICENSE', 'RAINBOW-LICENSE']) fs.copyFileSync(path.join(__dirname, 'highlighting', name), path.join(destination, name));
