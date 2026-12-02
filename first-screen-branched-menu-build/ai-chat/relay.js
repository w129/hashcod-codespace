// Cliente del relevo de IA de Hashcod (ai-relay/, docs/AI_CHAT.md): la clave viaja en una cabecera, nunca en la URL; la respuesta
// llega en vivo (SSE) y se reparte en eventos: text, reasoning, tool, citations, usage, done, error.

export class RelayError extends Error {
  constructor(message, { status = 0, detail = '', keyProblem = false } = {}) {
    super(message);
    this.status = status;
    this.detail = detail;
    this.keyProblem = keyProblem;
  }
}

const headers = key => ({ 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', 'X-Hashcod-Ai-Key': key });

async function failure(res) {
  let j = null;
  try { j = await res.json(); } catch { /* respuesta sin JSON */ }
  if (!j) return new RelayError(res.status === 404 ? 'El chat de IA todavía no está disponible en este servidor.' : `El servidor respondió ${res.status}.`, { status: res.status });
  return new RelayError(j.error || 'No se pudo hablar con la IA.', { status: j.status || res.status, detail: j.detail || '', keyProblem: Boolean(j.keyProblem) });
}

/** Lista real de modelos del proveedor con esa clave (también sirve para comprobar la clave). */
export async function listModels(provider, key, signal) {
  const res = await fetch('/api/ai-chat/models', { method: 'POST', credentials: 'same-origin', headers: headers(key), body: JSON.stringify({ provider }), signal });
  if (!res.ok) throw await failure(res);
  return res.json();
}

/** Manda la conversación y llama a onEvent(tipo, datos) por cada trozo de la respuesta, al momento. */
export async function streamChat({ provider, model, system, messages, tools, key, signal, onEvent }) {
  const res = await fetch('/api/ai-chat/stream', {
    method: 'POST', credentials: 'same-origin', headers: headers(key), signal,
    body: JSON.stringify({ provider, model, system, messages, tools: tools && tools.length ? tools : undefined }),
  });
  if (!res.ok) throw await failure(res);
  const reader = res.body.getReader(), dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let cut;
    while ((cut = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, cut);
      buf = buf.slice(cut + 2);
      const ev = /^event: (.+)$/m.exec(block)?.[1], data = /^data: (.*)$/m.exec(block)?.[1];
      if (!ev || data === undefined) continue;
      let parsed = null;
      try { parsed = JSON.parse(data); } catch { continue; }
      if (ev === 'error') throw new RelayError(parsed.message || 'La IA cortó la respuesta.');
      onEvent(ev, parsed);
    }
  }
}
