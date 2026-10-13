const fs = require('node:fs');
const path = require('node:path');
const source = path.join(__dirname, 'node_modules/pdfjs-dist');
const destination = path.join(__dirname, '../components/file-vault-pdf');
fs.mkdirSync(destination, { recursive: true });
// The worker gets the same fallbacks as the page (pdf-upsert-polyfill.js): Electron 37 lacks Uint8Array.toHex and Math.sumPrecise, which pdf.js 6 calls.
fs.writeFileSync(path.join(destination, 'worker.js'), fs.readFileSync(path.join(__dirname, 'pdf-upsert-polyfill.js'), 'utf8') + '\n' + fs.readFileSync(path.join(source, 'build/pdf.worker.min.mjs'), 'utf8'));
for (const name of ['wasm', 'standard_fonts', 'cmaps']) {
  fs.cpSync(path.join(source, name), path.join(destination, name), { recursive: true });
}
fs.copyFileSync(path.join(source, 'LICENSE'), path.join(destination, 'LICENSE'));
