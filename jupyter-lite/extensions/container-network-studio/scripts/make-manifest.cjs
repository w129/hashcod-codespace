// Writes install-manifest.json: version and SHA-256 of every file of labextension/, checked by scripts/install.py.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const root = path.join(__dirname, '..');
const lab = path.join(root, 'labextension');
const files = {};
(function walk(dir) {
  for (const n of fs.readdirSync(dir).sort()) {
    const p = path.join(dir, n);
    if (fs.statSync(p).isDirectory()) walk(p);
    else files[path.relative(lab, p).split(path.sep).join('/')] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  }
})(lab);
const sorted = Object.fromEntries(Object.keys(files).sort().map(k => [k, files[k]]));
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
fs.writeFileSync(path.join(root, 'install-manifest.json'), JSON.stringify({ name: '@hashcod/container-network-studio', version, files: sorted }, null, 1) + '\n');
console.log(`install-manifest.json: ${Object.keys(sorted).length} archivos, versión ${version}`);
