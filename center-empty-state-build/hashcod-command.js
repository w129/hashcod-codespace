import { parseHashcodCommand, COMMANDS, TOOL_TARGETS } from './hashcod-command-language.js';
import { openMarkdownStore } from './markdown-store.js';
import { getPanes } from './hatch-pane-registry.js';
import { describeWorkspace } from './command-workspace-data.js';
import { findFile } from './file-command-store.js';
export { parseHashcodCommand, completeHashcodCommand, COMMANDS, COMMAND_EXAMPLES, commandNavigationTarget, MAX_COMMAND_SOURCE_LENGTH } from './hashcod-command-language.js';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMIT = 160 * 1024;
const abort = signal => { if (signal?.aborted) throw new DOMException('Consulta cancelada.', 'AbortError'); };
const bounded = (value, max = 200) => typeof value === 'string' && value.length <= max && !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(value);
async function jsonRequest(url, { body, signal } = {}) {
  abort(signal); const controller = new AbortController(); const stop = () => controller.abort();
  signal?.addEventListener('abort', stop, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 20000);
  try {
    const response = await fetch(url, { method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
      headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    if (!response.ok) {
      await response.body?.cancel();
      if ([401, 403].includes(response.status)) throw Object.assign(new Error('Tu sesión no permite esta consulta. Inicia sesión y comprueba tu acceso a la herramienta.'), { code: response.status === 401 ? 'SESSION' : 'ACCESS' });
      if (response.status === 409) throw new Error('Carga un modelo válido desde la fábrica antes de predecir un rol.');
      if (response.status === 429) throw new Error('Demasiadas consultas. Espera un momento.');
      if (response.status === 422) throw new Error('La minired rechazó las skills. Comprueba el modelo y los datos.');
      throw new Error('El servicio no está disponible. Inténtalo de nuevo.');
    }
    if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '') || Number(response.headers.get('content-length') || 0) > LIMIT) {
      await response.body?.cancel(); throw new Error('El servicio devolvió una respuesta no válida.');
    }
    let content = '';
    if (response.body?.getReader) {
      const reader = response.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true }); let bytes = 0;
      try {
        for (;;) {
          const part = await reader.read(); if (part.done) break; bytes += part.value.byteLength;
          if (bytes > LIMIT) throw new Error('La respuesta supera el límite permitido.');
          content += decoder.decode(part.value, { stream: true });
        }
        content += decoder.decode();
      } catch (error) { try { await reader.cancel(); } catch { /* Abort may already have closed the stream. */ } throw error; }
      finally { reader.releaseLock(); }
    } else { content = await response.text(); if (new TextEncoder().encode(content).length > LIMIT) throw new Error('La respuesta supera el límite permitido.'); }
    abort(signal); let data;
    try { data = JSON.parse(content); } catch { throw new Error('El servicio devolvió una respuesta no válida.'); }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('El servicio devolvió una respuesta no válida.');
    return data;
  } catch (error) {
    abort(signal);
    if (timedOut) throw new Error('La consulta tardó demasiado. Inténtalo de nuevo.');
    if (error instanceof TypeError) throw new Error('No se pudo leer la respuesta. Comprueba tu conexión y vuelve a intentarlo.');
    throw error;
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
}
export async function readHashcodCommandOwner({ signal } = {}) {
  const data = await jsonRequest('/api/platform-auth?action=session', { signal });
  if (data.signedIn !== true || typeof data.userId !== 'string' || !UUID.test(data.userId)) throw Object.assign(new Error('Inicia sesión para consultar los datos de tu cuenta.'), { code: 'SESSION' });
  return data.userId.toLowerCase();
}
async function verifyOwner(owner, signal) {
  abort(signal);
  if (await readHashcodCommandOwner({ signal }) !== owner) throw Object.assign(new Error('La cuenta cambió. Vuelve a ejecutar el comando con tu sesión actual.'), { code: 'ACCOUNT_CHANGED' });
  abort(signal);
}
const FILE_TEXT_MAX_UPLOAD = 20 * 1024 * 1024, FILE_TEXT_MAX_RESPONSE = 6 * 1024 * 1024;
// «hashcod ver»: el archivo ya abierto con su código va a /api/hashcod-file-text, que lo convierte a Markdown y no guarda nada.
async function fileToText(name, blob, signal) {
  abort(signal); const controller = new AbortController(); const stop = () => controller.abort();
  signal?.addEventListener('abort', stop, { once: true });
  let timedOut = false; const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 45000);
  try {
    const response = await fetch('/api/hashcod-file-text', { method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: controller.signal, body: blob,
      headers: { 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/octet-stream', 'X-Hashcod-File-Name': encodeURIComponent(name) } });
    if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '') || Number(response.headers.get('content-length') || 0) > FILE_TEXT_MAX_RESPONSE) {
      await response.body?.cancel(); throw new Error(response.ok ? 'El conversor devolvió una respuesta no válida.' : 'El conversor no está disponible. Inténtalo de nuevo.');
    }
    const raw = await response.text(); abort(signal);
    if (raw.length > FILE_TEXT_MAX_RESPONSE) throw new Error('La respuesta supera el límite permitido.');
    let data; try { data = JSON.parse(raw); } catch { throw new Error('El conversor devolvió una respuesta no válida.'); }
    if (response.status === 401) throw Object.assign(new Error('Inicia sesión para ver tus archivos.'), { code: 'SESSION' });
    if (!response.ok || data?.ok !== true) throw Object.assign(new Error(bounded(data?.error, 300) && data.error.trim() ? data.error : 'No se pudo convertir el archivo.'), { review: fileReview(data?.review) });
    if (typeof data.markdown !== 'string') throw new Error('El conversor devolvió una respuesta no válida.');
    return data;
  } catch (error) {
    abort(signal);
    if (timedOut) throw new Error('La conversión tardó demasiado. Inténtalo de nuevo.');
    if (error instanceof TypeError) throw new Error('No se pudo enviar el archivo al conversor. Comprueba tu conexión.');
    throw error;
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
}
// La revisión del servidor (opencriptg-web/internal/filereview, derivado de LazaScope): huella SHA-256, nombre frente a contenido
// y, en los scripts, qué hacen sus órdenes. Solo se aceptan campos acotados.
function fileReview(value) {
  if (!value || typeof value !== 'object' || !/^[0-9a-f]{64}$/.test(value.sha256 || '')) return null;
  const list = items => Array.isArray(items) ? items.filter(item => bounded(item, 300)).slice(0, 20) : [];
  const notes = list(value.notes), signs = list(value.signs);
  return Object.freeze({ sha256: value.sha256, kind: bounded(value.kind, 60) ? value.kind : '', script: value.script === true, notes, signs, notable: notes.length + signs.length > 0 });
}
async function viewFile(name, signal) {
  const file = findFile(name);
  if (!file) throw new Error(`No hay ningún archivo «${name}» en Files. Súbelo o copia el comando desde su ficha.`);
  const vault = typeof window !== 'undefined' ? window.HashcodFileVaultTotp : null;
  if (typeof vault?.preview !== 'function') throw new Error('Files aún no está listo. Recarga la plataforma y vuelve a intentarlo.');
  const blob = await vault.preview(file); abort(signal);
  if (!blob) return { title: 'Vista cancelada', lines: ['No se verificó el código del archivo: no se abrió nada.'], cancelled: true };
  if (!(blob instanceof Blob)) throw new Error('No se pudo abrir el archivo.');
  if (blob.size > FILE_TEXT_MAX_UPLOAD) throw new Error('El archivo supera 20 MB: descárgalo desde Files para abrirlo.');
  let data;
  try { data = await fileToText(file.name, blob, signal); }
  catch (error) { if (!error.review) throw error; return { title: `${file.name}: no se muestra como texto`, lines: [error.message], review: error.review }; }
  const warnings = Array.isArray(data.warnings) ? data.warnings.filter(item => bounded(item, 300)).slice(0, 5) : [];
  return { title: file.name, lines: [], viewer: Object.freeze({ name: file.name, format: bounded(data.format, 80) ? data.format : '', size: blob.size, uploadedAt: file.uploadedAt || null,
    words: Number.isSafeInteger(data.words) ? data.words : 0, pages: Number.isSafeInteger(data.pages) ? data.pages : 0, truncated: data.truncated === true, warnings, text: data.markdown, review: fileReview(data.review) }) };
}
export async function executeHashcodCommand(input, { signal, language, languages } = {}) {
  abort(signal);
  // An AI-generated AST is untrusted. Only reparsed source selects a fixed operation.
  const command = parseHashcodCommand(typeof input === 'string' ? input : input?.source);
  if (command.id === 'blocks' || command.id === 'diagnostics') {
    const rows = describeWorkspace(getPanes());
    if (command.id === 'blocks') return { title: `${rows.length} bloques abiertos`, lines: rows.map(row => `${row.id} · ${row.filename} · ${row.importable ? 'con.dat / st-net' : 'edición manual'}${row.execution === 'editor-only' ? ' · solo editor' : ''}`) };
    return { title: 'Diagnóstico del espacio de trabajo', lines: [`${rows.length} bloques abiertos · ${rows.filter(row => row.modified).length} modificados.`, `${rows.filter(row => row.importable).length} destinos de importación en la vista actual.`, `${rows.reduce((total, row) => total + row.characters, 0)} caracteres en los bloques.`, 'Este resumen no compila ni valida la sintaxis de los lenguajes.', 'con.dat y st-net preparan código; el entrenamiento ONNX se realiza en tu software local.'] };
  }
  if (command.id === 'stnet') {
    const items = command.args.items.map((item, index) => {
      const selected = languages?.[index] || item.language;
      if (!selected || !item.candidates.some(candidate => candidate.id === selected)) throw new Error(`Elige el lenguaje del fragmento ${index + 1} antes de preparar la minired.`);
      return Object.freeze({ language: selected, code: item.code });
    });
    if (new Set(items.map(item => item.language)).size !== items.length) throw new Error('Dos fragmentos tienen el mismo destino. Únelos antes de importar.');
    return { title: 'Bloques de minired preparados', lines: [`${items.length} bloques preparados con tu código.`, 'No se entrenó, ejecutó ni publicó ningún modelo.'], editorImport: { items, batch: true } };
  }
  if (command.id === 'import') {
    const selected = language || command.args.language;
    if (!selected || !command.args.candidates.some(item => item.id === selected)) throw new Error('La sintaxis es ambigua. Elige el lenguaje del bloque antes de enviar el código.');
    const target = command.args.candidates.find(item => item.id === selected);
    return { title: `Código para ${target.label}`, lines: ['Se enviará al bloque de código correspondiente.'], editorImport: { language: selected, code: command.args.code } };
  }
  if (command.id === 'view') return viewFile(command.args.name, signal);
  if (command.id === 'help') return { title: 'Comandos de Hashcod', lines: [...COMMANDS.map(item => `${item.syntax} — ${item.description}`), `Herramientas: ${TOOL_TARGETS.map(tool => tool.id).join(', ')}.`, 'Crear redes, asignar roles y ejecutar flujos no son comandos disponibles todavía.'] };
  if (command.id === 'open') {
    const tool = TOOL_TARGETS.find(item => item.id === command.args.target);
    return { title: `Abrir ${tool.label}`, lines: ['Se abrirá la herramienta con los mismos controles de acceso que su botón.'], action: { event: tool.event, detail: { slot: tool.slot } } };
  }
  const ownerId = await readHashcodCommandOwner({ signal });
  if (command.id === 'search') {
    let connection;
    try {
      connection = await openMarkdownStore(ownerId, { signal }); abort(signal); await verifyOwner(ownerId, signal);
      const rows = await connection.list(command.args.query); abort(signal); await verifyOwner(ownerId, signal);
      if (!Array.isArray(rows) || rows.length > 100 || rows.some(row => !UUID.test(row?.id || '') || !bounded(row.title, 2000))) throw new Error('La biblioteca devolvió resultados no válidos.');
      const lines = rows.length ? rows.slice(0, 20).map(row => row.title) : ['No hay coincidencias guardadas para esta búsqueda.'];
      if (rows.length > 20) lines.push('Se muestran los primeros 20 resultados.');
      return { ownerId, title: `${rows.length} resultados en este navegador`, lines };
    } finally { try { await connection?.close(); } catch { if (!signal?.aborted) throw new Error('No se pudo cerrar la conexión local. Vuelve a abrir la herramienta.'); } }
  }
  const data = command.id === 'status' ? await jsonRequest('/api/minired/status', { signal })
    : await jsonRequest('/api/predecir-rol', { body: { skills_usuario: command.args.skills }, signal });
  await verifyOwner(ownerId, signal);
  if (data.ok !== true) throw new Error('La minired devolvió una respuesta no válida.');
  if (command.id === 'status') {
    if (typeof data.active !== 'boolean') throw new Error('El estado de la minired no es válido.');
    if (!data.active) return { ownerId, title: 'Minired sin modelo activo', lines: ['Carga metadata.json y minired.onnx desde la fábrica o tu software local.'] };
    if (!bounded(data.version) || !data.version.trim() || !Number.isSafeInteger(data.skills_count) || data.skills_count < 0 || !Number.isSafeInteger(data.roles_count) || data.roles_count < 0) throw new Error('El estado de la minired no es válido.');
    return { ownerId, title: 'Modelo activo', lines: [`Versión: ${data.version}`, `Skills: ${data.skills_count} · Roles: ${data.roles_count}`] };
  }
  if (!bounded(data.rol_recomendado) || !data.rol_recomendado.trim() || !Number.isFinite(data.porcentaje_afinidad) || data.porcentaje_afinidad < 0 || data.porcentaje_afinidad > 100) throw new Error('La predicción devolvió un resultado no válido.');
  return { ownerId, title: data.rol_recomendado, lines: [`Afinidad: ${data.porcentaje_afinidad.toFixed(2)} %`, 'Predicción del modelo activo; no asigna ni modifica el rol del usuario.'] };
}


