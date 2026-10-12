// Agent engine for the "Espacio de agentes" (Toolbook slot 2-2). Everything the agent can do happens inside a virtual project that lives in
// the user's browser: there is no shell, no network and no host file access. Pure and injectable (send/workspace) so it runs in Node tests.
// Ideas follow PI-Desktop (https://github.com/vastsa/PI-Desktop, LGPL-3.0): projects, persistent sessions, plan, sub-agents, model freedom.

export const LIMITS = { files: 300, fileChars: 200000, totalChars: 3000000, pathChars: 200, resultChars: 20000, steps: 14, subSteps: 6, planItems: 20 };

export const PATH_RE = /^[\p{L}\p{N}_.\- ()[\]@+,=#%]+(?:\/[\p{L}\p{N}_.\- ()[\]@+,=#%]+)*$/u;
export function cleanPath(input) {
  let path = String(input ?? '').replace(/\\/g, '/').replace(/^\.?\/+/, '').replace(/\/+/g, '/').replace(/\/$/, '');
  if (!path || path.length > LIMITS.pathChars || path.split('/').some(part => part === '..' || part === '.' || part === '') || !PATH_RE.test(path)) return null;
  return path;
}

/** Virtual project files: Map path -> text. Every mutation is bounded. */
export class Workspace {
  constructor(files = {}) { this.files = new Map(Object.entries(files)); this.touched = new Set(); }
  get total() { let n = 0; for (const v of this.files.values()) n += v.length; return n; }
  list(prefix = '') { return [...this.files.keys()].filter(p => !prefix || p === prefix || p.startsWith(prefix.replace(/\/?$/, '/'))).sort(); }
  read(path) { return this.files.get(path); }
  write(path, content) {
    const p = cleanPath(path); if (!p) throw new Error('Ruta no válida (usa rutas relativas como docs/notas.md, sin «..»).');
    const text = String(content ?? '');
    if (text.length > LIMITS.fileChars) throw new Error(`El archivo supera ${LIMITS.fileChars.toLocaleString('es')} caracteres.`);
    if (!this.files.has(p) && this.files.size >= LIMITS.files) throw new Error(`El proyecto ya tiene ${LIMITS.files} archivos (máximo).`);
    if (this.total - (this.files.get(p)?.length || 0) + text.length > LIMITS.totalChars) throw new Error('El proyecto superaría el tamaño máximo.');
    this.files.set(p, text); this.touched.add(p); return p;
  }
  remove(path) { const p = cleanPath(path); if (!p || !this.files.has(p)) return false; this.files.delete(p); this.touched.add(p); return true; }
  toObject() { return Object.fromEntries([...this.files.entries()].sort(([a], [b]) => a.localeCompare(b))); }
}

const obj = (properties, required = []) => ({ type: 'object', properties, required });
const str = description => ({ type: 'string', description });
export const TOOLS = [
  { name: 'list_files', description: 'Lista los archivos del proyecto (opcionalmente solo los de una carpeta).', parameters: obj({ prefix: str('Carpeta, p. ej. docs') }) },
  { name: 'read_file', description: 'Lee un archivo del proyecto. Con start/end lee solo ese rango de líneas (1 = primera).', parameters: obj({ path: str('Ruta del archivo'), start: { type: 'integer' }, end: { type: 'integer' } }, ['path']) },
  { name: 'write_file', description: 'Crea o reemplaza un archivo con el contenido completo.', parameters: obj({ path: str('Ruta del archivo'), content: str('Contenido completo') }, ['path', 'content']) },
  { name: 'edit_file', description: 'Cambia un fragmento exacto de un archivo existente. «old» debe aparecer una sola vez (o usa all=true).', parameters: obj({ path: str('Ruta del archivo'), old: str('Texto exacto a reemplazar'), new: str('Texto nuevo'), all: { type: 'boolean' } }, ['path', 'old', 'new']) },
  { name: 'delete_file', description: 'Borra un archivo del proyecto.', parameters: obj({ path: str('Ruta del archivo') }, ['path']) },
  { name: 'search', description: 'Busca texto en todos los archivos (sin distinguir mayúsculas). Devuelve archivo:línea.', parameters: obj({ query: str('Texto a buscar'), regex: { type: 'boolean', description: 'Tratar la búsqueda como expresión regular' } }, ['query']) },
  { name: 'update_plan', description: 'Actualiza el plan de trabajo visible para el usuario (lista completa de pasos con su estado).', parameters: obj({ items: { type: 'array', items: obj({ text: str('Paso'), status: { type: 'string', enum: ['pendiente', 'en_curso', 'hecho'] } }, ['text', 'status']) } }, ['items']) },
  { name: 'delegate', description: 'Delega una tarea de investigación a un subagente de solo lectura (lee y busca en el proyecto) y recibe su informe. Úsalo para explorar sin llenar tu contexto.', parameters: obj({ task: str('Tarea concreta y autocontenida') }, ['task']) },
];
export const READONLY_TOOLS = new Set(['list_files', 'read_file', 'search']);
export const PLAN_TOOLS = new Set([...READONLY_TOOLS, 'update_plan', 'delegate']);   // plan mode: investigate and plan, never change files
export const WRITE_TOOLS = new Set(['write_file', 'edit_file', 'delete_file']);
const clip = (text, n = LIMITS.resultChars) => (text.length > n ? text.slice(0, n) + `\n… (recortado: ${text.length - n} caracteres más)` : text);

/** Executes one tool call. Returns {content, isError}. `ctx.delegate` runs a sub-agent. Never throws. */
export async function executeTool(ws, call, ctx = {}) {
  const input = call.input && typeof call.input === 'object' ? call.input : {};
  try {
    switch (call.name) {
      case 'list_files': { const list = ws.list(String(input.prefix || '')); return ok(list.length ? list.map(p => `${p} (${ws.read(p).length} car.)`).join('\n') : 'El proyecto no tiene archivos.'); }
      case 'read_file': {
        const p = cleanPath(input.path), text = p && ws.read(p);
        if (text === undefined || text === false || !p) return bad(`No existe el archivo «${input.path}». Usa list_files.`);
        if (input.start || input.end) { const lines = text.split('\n'), from = Math.max(1, input.start | 0 || 1), to = Math.min(lines.length, input.end | 0 || lines.length); return ok(lines.slice(from - 1, to).map((l, i) => `${from + i}: ${l}`).join('\n')); }
        return ok(clip(text));
      }
      case 'write_file': { const p = ws.write(input.path, input.content); return ok(`Escrito ${p} (${String(input.content ?? '').length} caracteres).`); }
      case 'edit_file': {
        const p = cleanPath(input.path), text = p && ws.read(p);
        if (!p || text === undefined) return bad(`No existe el archivo «${input.path}».`);
        const old = String(input.old ?? ''); if (!old) return bad('«old» no puede estar vacío.');
        const count = text.split(old).length - 1;
        if (!count) return bad('No se encontró el texto indicado en «old». Léelo de nuevo y cópialo exacto.');
        if (count > 1 && !input.all) return bad(`«old» aparece ${count} veces; amplíalo para que sea único o usa all=true.`);
        ws.write(p, input.all ? text.split(old).join(String(input.new ?? '')) : text.replace(old, () => String(input.new ?? '')));
        return ok(`Editado ${p} (${input.all ? count : 1} cambio(s)).`);
      }
      case 'delete_file': return ws.remove(input.path) ? ok(`Borrado ${cleanPath(input.path)}.`) : bad(`No existe el archivo «${input.path}».`);
      case 'search': {
        const q = String(input.query ?? ''); if (!q) return bad('La búsqueda está vacía.');
        let re; try { re = input.regex ? new RegExp(q, 'i') : null; } catch { return bad('Expresión regular no válida.'); }
        const needle = q.toLowerCase(), hits = [];
        for (const p of ws.list()) ws.read(p).split('\n').forEach((line, i) => { if (hits.length < 100 && (re ? re.test(line) : line.toLowerCase().includes(needle))) hits.push(`${p}:${i + 1}: ${line.trim().slice(0, 160)}`); });
        return ok(hits.length ? hits.join('\n') : 'Sin resultados.');
      }
      case 'update_plan': {
        const items = (Array.isArray(input.items) ? input.items : []).slice(0, LIMITS.planItems).map(i => ({ text: String(i?.text ?? '').slice(0, 200), status: ['pendiente', 'en_curso', 'hecho'].includes(i?.status) ? i.status : 'pendiente' })).filter(i => i.text);
        ctx.setPlan?.(items); return ok(`Plan actualizado (${items.length} pasos).`);
      }
      case 'delegate': {
        if (!ctx.delegate) return bad('No hay subagentes disponibles en este contexto.');
        const report = await ctx.delegate(String(input.task ?? '').slice(0, 2000)); return ok(clip(report || '(el subagente no devolvió informe)'));
      }
      default: return bad(`Herramienta desconocida: ${call.name}.`);
    }
  } catch (error) { return bad(error?.message || 'La herramienta falló.'); }
}
const ok = content => ({ content, isError: false });
const bad = content => ({ content, isError: true });

export function systemPrompt({ project, ws, plan = [], readonly = false, planMode = false }) {
  const files = ws.list().slice(0, 80).map(p => `- ${p}`).join('\n') || '(vacío)';
  return [
    `Eres un agente de trabajo dentro de «Espacio de agentes» de Hashcod. Trabajas SOLO dentro del proyecto virtual «${project}» del usuario: no tienes terminal, red ni acceso a su equipo.`,
    planMode ? 'Estás en modo Plan: investiga con list_files, read_file y search (o delega) y deja el plan con update_plan; NO modifiques archivos. El usuario aprobará el plan antes de que lo ejecutes.' : '',
    readonly ? 'Eres un subagente de solo lectura: investiga con list_files, read_file y search y responde con un informe claro y breve.'
      : 'Usa las herramientas para leer, crear y editar archivos del proyecto. Para tareas de varios pasos mantén el plan con update_plan. Para explorar mucho contenido sin llenar tu contexto, delega con delegate.',
    'Reglas: lee antes de editar; usa edit_file para cambios pequeños y write_file para archivos nuevos; no inventes contenido de archivos que no leíste; responde en el idioma del usuario, con claridad y sin rodeos; al terminar resume qué hiciste.',
    `Archivos del proyecto:\n${files}`,
    plan.length ? `Plan actual:\n${plan.map(p => `- [${p.status}] ${p.text}`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n');
}

/**
 * Runs the agent loop for one user turn. `send({system, messages, tools})` returns {text, toolCalls, stop, usage} (the server relay) or throws.
 * Returns { messages (new ones), steps, stopped }. onEvent receives {type:'text'|'tool'|'result'|'plan'|'usage', ...}.
 */
export async function runAgent({ send, project, ws, history = [], userText, plan = [], setPlan = () => {}, maxSteps = LIMITS.steps, signal, onEvent = () => {}, readonly = false, depth = 0, planMode = false, confirm = null }) {
  const messages = [...history, { role: 'user', content: userText }];
  const added = [{ role: 'user', content: userText }];
  const tools = readonly ? TOOLS.filter(t => READONLY_TOOLS.has(t.name)) : planMode ? TOOLS.filter(t => PLAN_TOOLS.has(t.name)) : TOOLS;
  let currentPlan = plan; const setP = items => { currentPlan = items; setPlan(items); onEvent({ type: 'plan', items }); };
  let steps = 0, stopped = '';
  while (steps < maxSteps) {
    if (signal?.aborted) { stopped = 'abort'; break; }
    steps += 1;
    const turn = await send({ system: systemPrompt({ project, ws, plan: currentPlan, readonly, planMode }), messages, tools });
    if (signal?.aborted) { stopped = 'abort'; break; }
    const assistant = { role: 'assistant', text: turn.text || '', toolCalls: turn.toolCalls || [] };
    messages.push(assistant); added.push(assistant);
    if (turn.usage) onEvent({ type: 'usage', usage: turn.usage, depth });
    if (assistant.text) onEvent({ type: 'text', text: assistant.text, depth });
    if (!assistant.toolCalls.length) { if (turn.stop === 'length') stopped = 'length'; break; }
    const results = [];
    for (const call of assistant.toolCalls) {
      onEvent({ type: 'tool', call, depth });
      const allowed = readonly ? READONLY_TOOLS.has(call.name) : planMode ? PLAN_TOOLS.has(call.name) : true;
      const ctx = { setPlan: setP, delegate: readonly || depth > 0 ? null : async task => {
        const sub = await runAgent({ send, project, ws, userText: task, maxSteps: LIMITS.subSteps, signal, onEvent, readonly: true, depth: depth + 1 });
        return [...sub.messages].reverse().find(m => m.role === 'assistant' && m.text)?.text || '';
      } };
      let result;
      if (!allowed) result = { content: readonly ? 'Herramienta no permitida para un subagente de solo lectura.' : 'Modo Plan: no se pueden modificar archivos hasta aprobar el plan.', isError: true };
      else if (confirm && WRITE_TOOLS.has(call.name) && !(await confirm(call))) result = { content: 'El usuario denegó esta acción.', isError: true };   // permission mode «Preguntar»
      else result = await executeTool(ws, call, ctx);
      results.push({ id: call.id, name: call.name, content: clip(result.content), isError: result.isError });
      onEvent({ type: 'result', call, result, depth });
    }
    const toolMessage = { role: 'tool', results }; messages.push(toolMessage); added.push(toolMessage);
  }
  if (!stopped && steps >= maxSteps && added[added.length - 1].role === 'tool') stopped = 'steps';
  return { messages: added, steps, stopped };
}

/** First words of a conversation as a session title. */
export const titleOf = text => String(text).replace(/\s+/g, ' ').trim().slice(0, 48) || 'Sesión nueva';
