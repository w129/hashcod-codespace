import EXTRA_LANGUAGES from './hatch-extra-languages-data.js';
import { MODERN_LANGUAGES } from './hatch-modern-languages.js';

const core = [['tsx', 'my-component.tsx'], ['javascript', 'script.js'], ['css', 'styles.css'], ['java', 'Main.java'], ['html', 'index.html'], ['python', 'main.py']];
export const WORKSPACE_FILES = Object.freeze(Object.fromEntries([...core, ...EXTRA_LANGUAGES.map(item => [item.id, item.filename])]));
export const MAX_ARCHIVE_BYTES = 8 * 1024 * 1024;
const modern = new Set(MODERN_LANGUAGES.map(item => item.id));
const bytes = value => new TextEncoder().encode(value).length;
const fail = message => { throw new Error(message); };
function shape(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
function validate(value) {
  if (!shape(value, ['schema', 'createdAt', 'blocks']) || value.schema !== 'hashcod.command.archive.v1' || typeof value.createdAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value.createdAt) || !Number.isFinite(Date.parse(value.createdAt))) fail('La copia no tiene un formato compatible.');
  if (!Array.isArray(value.blocks) || !value.blocks.length || value.blocks.length > Object.keys(WORKSPACE_FILES).length) fail('La copia debe contener entre 1 y 58 bloques.');
  let total = 0; const ids = new Set();
  const blocks = value.blocks.map(block => {
    if (!shape(block, ['id', 'filename', 'code']) || typeof block.id !== 'string' || !Object.hasOwn(WORKSPACE_FILES, block.id) || block.filename !== WORKSPACE_FILES[block.id] || typeof block.code !== 'string' || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(block.code) || ids.has(block.id)) fail('Hay bloques desconocidos, duplicados o con datos no válidos.');
    ids.add(block.id); const size = bytes(block.code); total += size;
    if (size > (modern.has(block.id) ? 65536 : 262144)) fail('Un bloque supera su límite: 64 KiB para los lenguajes recientes y 256 KiB para los demás.');
    return Object.freeze({ id: block.id, filename: block.filename, code: block.code });
  });
  if (total > 4 * 1024 * 1024) fail('La copia supera los 4 MiB de código permitidos.');
  return Object.freeze({ schema: value.schema, createdAt: value.createdAt, blocks: Object.freeze(blocks) });
}
export function parseWorkspaceArchive(source) {
  if (typeof source !== 'string' || source.length > MAX_ARCHIVE_BYTES || bytes(source) > MAX_ARCHIVE_BYTES) fail('El archivo de copia admite hasta 8 MiB.');
  let value; try { value = JSON.parse(source); } catch { fail('El archivo no contiene JSON válido.'); }
  return validate(value);
}
export function encodeWorkspaceArchive(panes) {
  if (panes.some(pane => pane.ready === false)) fail('Espera a que se carguen todos los borradores antes de descargar la copia.');
  const data = validate({ schema: 'hashcod.command.archive.v1', createdAt: new Date().toISOString(), blocks: panes.map(pane => ({ id: pane.id, filename: pane.filename, code: pane.code })) });
  const source = JSON.stringify(data, null, 2);
  if (bytes(source) > MAX_ARCHIVE_BYTES) fail('La copia serializada supera los 8 MiB permitidos.');
  return source;
}
