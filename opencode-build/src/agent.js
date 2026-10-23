// The agent loop: one turn at a time against /api/pi-agent/chat (pi-agent.php, the exact same relay used by
// Espacio de agentes — the user's own BYOK key, shared sealed cookie, no server-side shell/file/network tool).
// Message shape matches pi-agent.php's piCleanMessages() exactly: user{content} | assistant{text, toolCalls[]} | tool{results[]}.
import * as storage from './storage.js';

const SYSTEM_BASE = `Eres un agente de ingeniería de software que trabaja dentro de una máquina Linux real (Bash 5), aislada en el navegador del usuario, con un workspace en /workspace. Usa las herramientas (bash, read, write, edit, list, glob, grep) para cumplir lo que te pidan: explora antes de escribir, haz el cambio más pequeño que resuelva la tarea, y verifica el resultado (ejecuta lo que hayas creado o corregido) antes de darlo por terminado. Responde en español, de forma breve y concreta.

Tienes memoria persistente entre sesiones: cuando el usuario te corrija algo o te pida recordar una preferencia, usa la herramienta "remember". Cuando el usuario te pida trabajar "como siempre" o mencione un procedimiento guardado, usa "list_skills" y luego "use_skill" para traerlo.

Para cálculos o lógica rápidos usa "stack_eval" (una máquina de pilas estilo Forth, instantánea, sin pasar por la VM) en vez de "bash" cuando no necesites el sistema de archivos real. Cuando el problema se modela mejor como una pila, cola, lista, conjunto, mapa o montículo con nombre propio (en vez de una sola pila numérica), usa "ds_eval" (estructuras de datos reales de la librería Go emirpasic/gods).`;

/** Folds Memory + Skills (storage.js — inspired by two Cindy ideas, see there) into the base system prompt. */
async function buildSystem() {
  const [memory, skills] = await Promise.all([storage.getMemory(), storage.listSkills()]);
  let text = SYSTEM_BASE;
  if (memory) text += `\n\nMemoria guardada de sesiones anteriores:\n${memory}`;
  if (skills.length) text += `\n\nSkills disponibles (usa use_skill con el nombre exacto para ver el procedimiento):\n${skills.map(s => `- ${s.name}: ${s.description}`).join('\n')}`;
  return text;
}

export function makeAgent({ tools, onStatus, onToolCall, onToolResult, onText, chat = defaultChat, getSystem = buildSystem }) {
  let messages = [];

  async function send(userText) {
    messages.push({ role: 'user', content: userText });
    for (let round = 0; round < 24; round++) {
      onStatus?.(round === 0 ? 'Pensando…' : 'Continuando…');
      const system = await getSystem(); // rebuilt every round: a `remember`/skill edit mid-turn is visible on the next round
      const turn = await chat({ system, messages, tools: tools.definitions, maxTokens: 4096 });
      if (turn.text) onText?.(turn.text);
      messages.push({ role: 'assistant', text: turn.text || '', toolCalls: turn.toolCalls || [] });
      if (turn.stop !== 'tool' || !turn.toolCalls?.length) { onStatus?.(null); return turn; }
      const results = [];
      for (const call of turn.toolCalls) {
        onToolCall?.(call);
        const result = await tools.call(call.name, call.input);
        onToolResult?.(call, result);
        results.push({ id: call.id, name: call.name, content: result.content, isError: !!result.isError });
      }
      messages.push({ role: 'tool', results });
    }
    onStatus?.(null);
    throw new Error('Se alcanzó el límite de pasos del agente (24) en este turno.');
  }

  return { send, get messages() { return messages; } };
}

async function defaultChat(body) {
  const response = await fetch('/api/pi-agent/chat', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => null);
  if (!data?.ok) { const err = new Error(data?.error || `Error del servidor (${response.status}).`); err.code = data?.code; throw err; }
  return data;
}
