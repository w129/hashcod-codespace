// El agente del chat de IA (docs/AI_CHAT.md): conversa en vivo y, con «Archivos del editor» encendido, trabaja con los archivos del
// editor de código mediante herramientas. Leer es automático; crear o cambiar un archivo SIEMPRE pasa por tu aprobación, viendo las
// diferencias (AI Tool Approval + AI Diff Review de KokonutUI). Máximo 10 vueltas por mensaje.
import { streamChat } from './relay';
import { editor } from './editor-bridge';

const MAX_ROUNDS = 10, MAX_READ = 120000;

export const EDITOR_TOOLS = [
  { name: 'list_files', description: 'Lista los archivos abiertos en el MCSI skill-creation (el editor de skills) de Hashcod: nombre (con su carpeta), número de líneas y cuál está activo.', parameters: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'read_file', description: 'Lee el contenido completo de un archivo del editor.', parameters: { type: 'object', properties: { name: { type: 'string', description: 'Nombre exacto del archivo, como lo da list_files.' } }, required: ['name'], additionalProperties: false } },
  { name: 'write_file', description: 'Crea un archivo nuevo o reemplaza todo el contenido de uno existente. La persona ve las diferencias y debe aprobarlo antes de que se aplique.', parameters: { type: 'object', properties: { name: { type: 'string' }, content: { type: 'string', description: 'Contenido completo del archivo.' } }, required: ['name', 'content'], additionalProperties: false } },
  { name: 'edit_file', description: 'Cambia un fragmento exacto de un archivo: old_text debe aparecer una sola vez. La persona ve las diferencias y debe aprobarlo.', parameters: { type: 'object', properties: { name: { type: 'string' }, old_text: { type: 'string' }, new_text: { type: 'string' } }, required: ['name', 'old_text', 'new_text'], additionalProperties: false } },
];

export function systemPrompt(p, withTools) {
  return [
    `Eres ${p.name}, un asistente dentro de Hashcod Codespace. Responde en el idioma de la persona (normalmente español), con claridad y en Markdown.`,
    withTools ? 'Tienes acceso a los archivos del MCSI skill-creation (el editor de skills) de Hashcod mediante herramientas: usa list_files y read_file para mirar antes de cambiar, y write_file o edit_file para proponer cambios (la persona los aprueba viendo las diferencias). No digas que cambiaste algo hasta que la herramienta lo confirme.' : '',
  ].filter(Boolean).join('\n');
}

const parseArgs = raw => { try { const v = JSON.parse(raw || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return null; } };
const findFile = name => editor().list().find(f => f.name === name);

/** Qué cambiaría una herramienta de escritura: {name, before, after, created} o un error para la IA. */
export function previewChange(call) {
  const args = parseArgs(call.arguments);
  if (!args) return { error: 'Los argumentos no son JSON válido.' };
  const name = String(args.name || '').trim();
  if (!name) return { error: 'Falta el nombre del archivo.' };
  const file = findFile(name), before = file ? editor().read(name) : '';
  if (call.name === 'write_file') {
    if (typeof args.content !== 'string') return { error: 'Falta content.' };
    return { name, before, after: args.content, created: !file };
  }
  if (!file) return { error: `No existe «${name}». Usa list_files para ver los nombres.` };
  const oldText = String(args.old_text ?? ''), newText = String(args.new_text ?? '');
  if (!oldText) return { error: 'old_text está vacío.' };
  const at = before.indexOf(oldText);
  if (at < 0) return { error: `old_text no aparece en «${name}». Lee el archivo y copia el fragmento exacto.` };
  if (before.indexOf(oldText, at + 1) >= 0) return { error: `old_text aparece más de una vez en «${name}»: incluye más contexto para que sea único.` };
  return { name, before, after: before.slice(0, at) + newText + before.slice(at + oldText.length), created: false };
}

function runReadTool(call) {
  const args = parseArgs(call.arguments);
  if (!args) return 'Error: los argumentos no son JSON válido.';
  if (call.name === 'list_files') {
    const files = editor().list();
    return JSON.stringify(files.map(f => ({ name: f.name, lines: f.lines, active: f.active })));
  }
  if (call.name === 'read_file') {
    const name = String(args.name || '');
    if (!findFile(name)) return `Error: no existe «${name}». Archivos: ${editor().list().map(f => f.name).join(', ')}`;
    const text = editor().read(name);
    return text.length > MAX_READ ? `${text.slice(0, MAX_READ)}\n…(recortado: el archivo tiene ${text.length} caracteres)` : text;
  }
  return `Error: herramienta desconocida «${call.name}».`;
}

/**
 * Una vuelta completa del agente sobre `messages` (formato del relevo). Hooks:
 *  onText(t), onReasoning(t), onCitations(list), onUsage(u), onStep(step), onAssistant(msg), onToolResult(msg)
 *  approve(change) → Promise<boolean>  (para write_file / edit_file)
 */
export async function runAgent({ provider, model, key, messages, withTools, signal, hooks }) {
  const convo = [...messages];
  const tools = withTools ? EDITOR_TOOLS : undefined;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    let text = '';
    const calls = [];
    let finish = 'stop';
    await streamChat({
      provider: provider.id, model, key, signal, tools, system: systemPrompt(provider, withTools), messages: convo,
      onEvent(ev, d) {
        if (ev === 'text') { text += d.t; hooks.onText?.(d.t); }
        else if (ev === 'reasoning') hooks.onReasoning?.(d.t);
        else if (ev === 'tool') calls.push({ id: d.id, name: d.name, arguments: d.arguments });
        else if (ev === 'citations') hooks.onCitations?.(d.sources || []);
        else if (ev === 'usage') hooks.onUsage?.(d);
        else if (ev === 'done') finish = d.finish;
      },
    });
    const assistant = { role: 'assistant', content: text, ...(calls.length ? { tool_calls: calls } : {}) };
    convo.push(assistant);
    hooks.onAssistant?.(assistant);
    if (!calls.length) return { finish, messages: convo };
    for (const call of calls) {
      if (signal?.aborted) throw new DOMException('Detenido', 'AbortError');
      let result;
      if (call.name === 'write_file' || call.name === 'edit_file') {
        const change = previewChange(call);
        if (change.error) {
          result = `Error: ${change.error}`;
          hooks.onStep?.({ id: call.id, call, status: 'error', detail: change.error });
        } else {
          hooks.onStep?.({ id: call.id, call, status: 'waiting', change });
          const ok = await hooks.approve({ id: call.id, call, ...change });
          if (ok) {
            try {
              editor().write(change.name, change.after);
              result = change.created ? `Listo: se creó «${change.name}».` : `Listo: se actualizó «${change.name}».`;
              hooks.onStep?.({ id: call.id, call, status: 'done', change });
            } catch (e) {
              result = `Error: ${e.message}`;
              hooks.onStep?.({ id: call.id, call, status: 'error', detail: e.message });
            }
          } else {
            result = 'La persona rechazó este cambio. No lo intentes de nuevo igual; pregunta qué prefiere.';
            hooks.onStep?.({ id: call.id, call, status: 'rejected', change });
          }
        }
      } else {
        hooks.onStep?.({ id: call.id, call, status: 'running' });
        try {
          result = runReadTool(call);
          hooks.onStep?.({ id: call.id, call, status: result.startsWith('Error:') ? 'error' : 'done', detail: result.startsWith('Error:') ? result.slice(7) : '' });
        } catch (e) {
          result = `Error: ${e.message}`;
          hooks.onStep?.({ id: call.id, call, status: 'error', detail: e.message });
        }
      }
      const toolMsg = { role: 'tool', tool_call_id: call.id, content: result };
      convo.push(toolMsg);
      hooks.onToolResult?.(toolMsg);
    }
  }
  return { finish: 'rounds', messages: convo };
}
