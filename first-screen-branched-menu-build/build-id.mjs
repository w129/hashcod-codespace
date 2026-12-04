// Huella del núcleo del editor (components/code-editor/bundle-entry.js) para su ?v=: cambia sola cuando cambia su código o sus
// dependencias, así el navegador nunca se queda con un núcleo viejo (antes era una fecha escrita a mano y se olvidaba subirla).
//   node build-id.mjs   → code-editor/core-version.generated.js (no se sube al repositorio)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const hash = crypto.createHash('sha256');
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).forEach(e => {
  const file = path.join(dir, e.name);
  if (e.isDirectory()) walk(file);
  else if (!e.name.endsWith('.generated.js')) hash.update(path.relative(here, file)).update(fs.readFileSync(file));
});
walk(path.join(here, 'code-editor'));
for (const f of ['code-editor.css', 'package-lock.json']) if (fs.existsSync(path.join(here, f))) hash.update(f).update(fs.readFileSync(path.join(here, f)));
const id = hash.digest('hex').slice(0, 12);
fs.writeFileSync(path.join(here, 'code-editor/core-version.generated.js'), `// generado por build-id.mjs\nexport const CORE_VERSION = '${id}';\n`);
console.log(`núcleo del editor: v=${id}`);
