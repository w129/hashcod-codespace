// The agent loop: one turn at a time against /api/pi-agent/chat (pi-agent.php — the exact same
// BYOK relay OpenCode/Espacio de agentes/Cuaderno use; see opencode-build/src/agent.js for the
// sibling this is modeled on, with OpenFilm's own system prompt and tool set (tools.js) swapped in.
const SYSTEM = `Eres un agente que escribe películas en el formato real de OpenFilm (github.com/openfilm/openfilm): un proyecto es un archivo film.html con <section> por pista (track) y adentro de cada una, clips — <iframe> para una "página" que dibuja cada instante con una función frame(t), o <video>/<audio>/<img> para material real. La regla de oro de una página: el mismo t siempre dibuja el mismo cuadro, sin importar qué se dibujó antes (las páginas se piden fuera de orden).

Una página mínima:
<script type="module">
window.film = {
  frame(t) { /* dibuja el cuadro completo en t segundos, con lo que sea: canvas, SVG, CSS, three.js, WebGL */ },
  duration: 4,   // opcional, en segundos
};
</script>

Un clip en el timeline:
<section>
  <iframe src="titulo.html#t=0,4"></iframe>
</section>
<section>
  <video src="assets/clip.mp4#t=12,18" at="4" style="left:160px;top:90px;width:1600px;height:900px"></video>
</section>

"#t=inicio,fin" recorta el archivo de origen; "at" es dónde arranca en el timeline completo; la posición y tamaño van en "style" (left/top/width/height sobre un escenario de 1920x1080); el orden de las <section> es el de las pistas (la primera, arriba).

Usa list_files para ver qué hay, read_file/write_file/edit_file para trabajar con film.html y las páginas, list_assets para ver qué video/audio/imagen subió el usuario (solo puedes referenciar lo que ya subió — no podés generar archivos de media vos mismo). Después de escribir, explicá brevemente qué cambiaste; el usuario ve la vista previa en vivo al lado. Responde en español, breve y concreto.`;

export function makeAgent({ tools, onStatus, onToolCall, onToolResult, onText, chat = defaultChat }) {
  let messages = [];

  async function send(userText) {
    messages.push({ role: 'user', content: userText });
    for (let round = 0; round < 24; round++) {
      onStatus?.(round === 0 ? 'Pensando…' : 'Continuando…');
      const turn = await chat({ system: SYSTEM, messages, tools: tools.definitions, maxTokens: 4096 });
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
