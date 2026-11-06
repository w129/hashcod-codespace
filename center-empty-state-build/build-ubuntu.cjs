// Builds Hashcod · Ubuntu (ubuntu-app/) into ../apps/ubuntu/ (gitignored; built in the Docker image): app.js + app.css + index.html.
// Served by ubuntu-app.php at /apps/ubuntu/ with its own CSP (no inline scripts; connect-src only to the local agent's loopback ports).
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const out = path.join(__dirname, '../apps/ubuntu');
fs.mkdirSync(out, { recursive: true });
esbuild.buildSync({ entryPoints: [path.join(__dirname, 'ubuntu-app/main.js')], bundle: true, minify: true, format: 'iife', target: 'es2020',
  outfile: path.join(out, 'app.js'), loader: { '.woff': 'file', '.woff2': 'file', '.ttf': 'file' }, legalComments: 'linked', logLevel: 'warning' });
fs.writeFileSync(path.join(out, 'index.html'), `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>Ubuntu Server · Hashcod</title>
<link rel="stylesheet" href="app.css">
</head>
<body>
<div id="app"></div>
<script src="app.js"></script>
</body>
</html>
`);
console.log('ubuntu →', path.relative(process.cwd(), out));
