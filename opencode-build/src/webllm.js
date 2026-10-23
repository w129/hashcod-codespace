// Free default engine: a small open-weight model (Hermes 2 Pro Mistral 7B) running ENTIRELY in the user's
// browser via WebGPU (@mlc-ai/web-llm, Apache-2.0) — no account, no API key, no cost to the platform or the
// user. Weaker than a frontier model at real coding tasks; the key form (BYOK, a real provider) stays
// available as the upgrade path, exactly as the user chose.
//
// web-llm only accepts the `tools` parameter (needed for bash/read/write/...) from a short, hard-coded list
// of models it has specifically validated for function calling (SUPPORTED_MODELS below, from web-llm's own
// chat.ts) — every smaller Llama/Qwen instruct build fails at the FIRST request with "not supported for
// ChatCompletionRequest.tools", not at load time, so this picks the smallest model on THAT list rather than
// the smallest model overall.
//
// The one deliberate exception to this app's same-origin-only network policy: the model's weight shards
// come from Hugging Face and its compiled WebGPU kernel from the web-llm project's own GitHub releases —
// both read-only downloads of public model files, never anything the platform serves itself. See
// opencode-app.php's CSP for the exact allow-listed hosts.
const MODEL_ID = 'Hermes-2-Pro-Mistral-7B-q4f16_1-MLC';

let enginePromise = null;

export function webgpuAvailable() {
  return typeof navigator !== 'undefined' && !!navigator.gpu;
}

export async function loadEngine(onProgress) {
  if (!webgpuAvailable()) throw new Error('Este navegador no soporta WebGPU: usa Chrome/Edge recientes, o conecta tu propia clave de API.');
  if (!enginePromise) {
    enginePromise = import('@mlc-ai/web-llm').then(({ CreateMLCEngine }) =>
      CreateMLCEngine(MODEL_ID, { initProgressCallback: report => onProgress?.(report.progress, report.text) })
    ).catch(e => { enginePromise = null; throw e; });
  }
  return enginePromise;
}

function toOpenAiMessages(system, messages) {
  const out = [{ role: 'system', content: system }];
  for (const m of messages) {
    if (m.role === 'user') out.push({ role: 'user', content: m.content });
    else if (m.role === 'assistant') {
      const msg = { role: 'assistant', content: m.text || null };
      if (m.toolCalls?.length) msg.tool_calls = m.toolCalls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.input || {}) } }));
      out.push(msg);
    } else if (m.role === 'tool') {
      for (const r of m.results) out.push({ role: 'tool', tool_call_id: r.id, content: (r.isError ? 'ERROR: ' : '') + r.content });
    }
  }
  return out;
}

/** Same {system, messages, tools, maxTokens} -> {text, toolCalls, stop, usage} contract as agent.js's `chat`. */
export async function webllmChat({ system, messages, tools, maxTokens }, onProgress) {
  const engine = await loadEngine(onProgress);
  const completion = await engine.chat.completions.create({
    messages: toOpenAiMessages(system, messages),
    max_tokens: Math.min(maxTokens || 1024, 1024), // small context model: keep replies short
    tools: tools?.length ? tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })) : undefined,
    tool_choice: tools?.length ? 'auto' : undefined,
  });
  const choice = completion.choices[0];
  const calls = (choice.message.tool_calls || []).map(c => {
    let input = {};
    try { input = JSON.parse(c.function.arguments || '{}'); } catch { /* malformed JSON from a small model: treat as no arguments */ }
    return { id: c.id || `call_${Math.random().toString(36).slice(2, 10)}`, name: c.function.name, input };
  });
  return {
    text: choice.message.content || '',
    toolCalls: calls,
    stop: calls.length ? 'tool' : choice.finish_reason === 'length' ? 'length' : 'end',
    usage: { input: completion.usage?.prompt_tokens || 0, output: completion.usage?.completion_tokens || 0 },
  };
}
