// Puente entre el chat de IA y el MCSI skill-creation: el agente usa sus archivos de verdad (los mismos que se ven en sus pestañas).
// - Con el editor montado en esta página (/skills-editor), el editor se registra y el agente trabaja sobre él, con su estado, su
//   deshacer y su guardado.
// - Sin él (la pantalla principal desde 2026-12-03, donde ahora está la tarjeta «Horas pico»), el agente lee y escribe los mismos archivos
//   guardados en este navegador (localStorage «hashcodCodeEditor», el formato de CodeEditor.jsx): al abrir el editor salen los cambios.
let api = null;
export function registerEditor(next) { api = next; return () => { if (api === next) api = null; }; }

const STORE_KEY = 'hashcodCodeEditor';
const MAX_FILES = 12, MAX_FILE = 512 * 1024;   // los límites de CodeEditor.jsx
const cleanName = name => String(name).replace(/[\\:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
const cleanPath = value => String(value).replace(/\\/g, '/').split('/').map(cleanName).filter(p => p && p !== '.' && p !== '..').join('/').slice(0, 200);
const uid = () => Math.random().toString(36).slice(2, 10);

function readStore() {
  const d = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
  return d && Array.isArray(d.files) && d.files.every(f => typeof f?.name === 'string' && typeof f?.doc === 'string') ? d : { files: [], active: null, wrap: false, folders: [] };
}
function storageOk() {
  try { localStorage.getItem(STORE_KEY); return true; } catch { return false; }
}
const stored = {
  list: () => { const d = readStore(); return d.files.map(f => ({ name: f.name, lines: f.doc.split('\n').length, active: f.id === d.active })); },
  read: name => { const f = readStore().files.find(x => x.name === name); if (!f) throw new Error(`No existe «${name}».`); return f.doc; },
  write: (rawName, content) => {
    const name = cleanPath(rawName);
    if (!name) throw new Error('El nombre del archivo no es válido.');
    if (content.length > MAX_FILE) throw new Error('El archivo pasa de 512 KB.');
    const d = readStore();
    const f = d.files.find(x => x.name === name);
    let result = 'updated';
    if (f) f.doc = content;
    else {
      if (d.files.length >= MAX_FILES) throw new Error(`El editor ya tiene ${MAX_FILES} archivos abiertos: cierra uno para crear otro.`);
      const id = uid();
      d.files.push({ id, name, doc: content, highlighted: [] });
      if (!d.active) d.active = id;
      result = 'created';
    }
    try { localStorage.setItem(STORE_KEY, JSON.stringify(d)); } catch { throw new Error('No queda espacio en este navegador para guardar el archivo.'); }
    return result;
  },
};

export const editorReady = () => Boolean(api) || storageOk();
export function editor() {
  if (api) return api;
  if (storageOk()) return stored;
  throw new Error('Este navegador no deja guardar los archivos del MCSI skill-creation.');
}
