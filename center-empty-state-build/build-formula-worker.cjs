const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const destination = path.join(__dirname, '../components/markdown');
fs.mkdirSync(destination, { recursive: true });
esbuild.buildSync({ entryPoints: [path.join(__dirname, 'formula-worker.js')], outfile: path.join(destination, 'formula-worker.js'), bundle: true, minify: true, format: 'esm', target: 'es2020', define: { 'process.env.NODE_ENV': '"production"' } });
fs.copyFileSync(path.join(__dirname, 'math-licenses/FORMULAJS-LICENSE'), path.join(destination, 'FORMULAJS-LICENSE'));
