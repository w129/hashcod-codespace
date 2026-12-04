// Traductor del MCSI skill-creation (botón «Traducir al inglés mientras escribes»): deja en components/translator/ el motor
// Bergamot (Mozilla, MPL-2.0; el de Firefox Translations: traduce dentro del navegador, sin mandar el texto a nadie) y el modelo
// español → inglés, alojados por la plataforma (sin CDN). El modelo se descarga por HTTPS de Mozilla una sola vez y se comprueba
// con las huellas SHA-256 publicadas en su registro; si no coinciden, la construcción falla. HASHCOD_TRANSLATOR_MODELS=<carpeta>
// usa una copia local (las mismas huellas). También deja una copia .gz de cada archivo para que Caddy la mande tal cual.
//   node build-translator.mjs
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, '../components/translator');
const pkg = path.join(here, 'node_modules/@browsermt/bergamot-translator');
const SOURCE = 'https://bergamot.s3.amazonaws.com/models/esen/';
export const ESEN = {
  model: { name: 'model.esen.intgemm.alphas.bin', size: 17140755, sha256: '4b6b7f451094aaa447d012658af158ffc708fc8842dde2f871a58404f5457fe0' },
  lex: { name: 'lex.50.50.esen.s2t.bin', size: 3860888, sha256: 'f11a2c23ef85ab1fee1c412b908d69bc20d66fd59faa8f7da5a5f0347eddf969' },
  vocab: { name: 'vocab.esen.spm', size: 825463, sha256: '909b1eea1face0d7f90a474fe29a8c0fef8d104b6e41e65616f864c964ba8845' },
};

const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');
const okFile = (file, f) => fs.existsSync(file) && fs.statSync(file).size === f.size && sha(fs.readFileSync(file)) === f.sha256;

async function download(f) {
  const local = process.env.HASHCOD_TRANSLATOR_MODELS;
  if (local) {
    const buf = fs.readFileSync(path.join(local, f.name));
    if (buf.length !== f.size || sha(buf) !== f.sha256) throw new Error(`${f.name}: la copia local no coincide con la huella de Mozilla`);
    return buf;
  }
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(SOURCE + f.name, { signal: AbortSignal.timeout(180000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      let buf = Buffer.from(await res.arrayBuffer());
      if (buf.length !== f.size && buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf); // por si llega comprimido sin avisar
      if (buf.length !== f.size || sha(buf) !== f.sha256) throw new Error('el archivo no coincide con la huella de Mozilla');
      return buf;
    } catch (err) {
      if (attempt >= 4) throw new Error(`${f.name}: ${err.message}`);
      await new Promise(r => setTimeout(r, 2000 * attempt));
    }
  }
}

fs.mkdirSync(path.join(out, 'worker'), { recursive: true });
fs.mkdirSync(path.join(out, 'esen'), { recursive: true });
for (const f of ['translator.js', 'worker/translator-worker.js', 'worker/bergamot-translator-worker.js', 'worker/bergamot-translator-worker.wasm']) {
  fs.copyFileSync(path.join(pkg, f), path.join(out, f));
}
const registry = { esen: {} };
for (const [part, f] of Object.entries(ESEN)) {
  const file = path.join(out, 'esen', f.name);
  if (!okFile(file, f)) fs.writeFileSync(file, await download(f));
  if (!fs.existsSync(file + '.gz') || fs.statSync(file + '.gz').mtimeMs < fs.statSync(file).mtimeMs) fs.writeFileSync(file + '.gz', zlib.gzipSync(fs.readFileSync(file), { level: 9 }));
  registry.esen[part] = { name: `/components/translator/esen/${f.name}`, size: f.size, expectedSha256Hash: f.sha256 };
}
fs.writeFileSync(path.join(out, 'registry.json'), JSON.stringify(registry));
fs.writeFileSync(path.join(out, 'NOTICE.txt'), [
  'Traductor del MCSI skill-creation (Hashcod Codespace).',
  '',
  'Motor: bergamot-translator 0.4.9 (@browsermt/bergamot-translator), Mozilla Public License 2.0.',
  '  https://github.com/browsermt/bergamot-translator — código fuente y licencia: https://mozilla.org/MPL/2.0/',
  'Modelo español → inglés (esen, Firefox Translations / Project Bergamot), Mozilla, Mozilla Public License 2.0.',
  '  https://github.com/mozilla/firefox-translations-models',
  '',
].join('\n'));
console.log(`traductor listo en components/translator (motor + modelo es→en verificado, ${Object.values(ESEN).reduce((a, f) => a + f.size, 0)} bytes)`);
