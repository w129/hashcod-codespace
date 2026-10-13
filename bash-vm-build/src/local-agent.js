// Client for the opt-in local terminal agent (local-agent/ in the repository): lets this page drive a real shell on the user's own machine.
// Nothing here is required: without the agent the Bash keeps running in the browser VM. The agent only answers this site's origin and only
// after the user approves the pairing on their machine; the token lives in memory (never localStorage) and is sent in the first WebSocket
// message, never in a URL. fetch/WebSocket are injectable for tests.
export const AGENT_HOST = '127.0.0.1';
export const AGENT_PORTS = Array.from({ length: 10 }, (_, i) => 47615 + i);

const baseOf = port => `http://${AGENT_HOST}:${port}`;

/** Looks for the agent on its small port range. Resolves to { base } or null. Never throws. */
export async function detectAgent({ fetchImpl = fetch, ports = AGENT_PORTS, timeoutMs = 700 } = {}) {
  const probe = async port => {
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(baseOf(port) + '/hashcod-agent/hello', { signal: ctl.signal, cache: 'no-store' });
      const body = res.ok ? await res.json() : null;
      return body && body.name === 'hashcod-local-agent' && body.version === 1 ? { base: baseOf(port) } : null;
    } catch { return null; } finally { clearTimeout(timer); }
  };
  const found = (await Promise.all(ports.map(probe))).filter(Boolean);
  return found[0] || null;
}

const PAIR_ERRORS = { denied_by_user: 'denied', recently_denied: 'recently_denied', approval_pending: 'approval_pending', origin_not_allowed: 'origin_not_allowed' };

/** Asks the agent to pair. The user approves in the agent's own window; this can take a while. */
export async function pairAgent(base, { fetchImpl = fetch, timeoutMs = 120000 } = {}) {
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), timeoutMs);
  let res;
  try { res = await fetchImpl(base + '/hashcod-agent/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: ctl.signal }); }
  catch { const e = new Error('No se pudo hablar con el agente local.'); e.code = 'network'; throw e; }
  finally { clearTimeout(timer); }
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.token) { const e = new Error('El agente no aprobó la conexión.'); e.code = PAIR_ERRORS[body.error] || 'failed'; throw e; }
  return { token: body.token, expiresAt: body.expiresAt };
}

/**
 * Opens a shell session. With persist the shell keeps running on the user's machine after this socket closes (tab closed, network drop) and can be
 * resumed by passing its id as `session` (the agent answers 4404 when it no longer exists). Returns { send, resize, close, end }:
 * close() detaches (the shell keeps running), end() terminates it.
 * Callbacks: onReady(backend, { session, resumed }), onOutput(text, replay), onExit(code), onClose(code).
 */
export function openSession(base, token, { cols = 80, rows = 24, persist = false, session, WebSocketImpl = WebSocket, onReady, onOutput, onExit, onClose } = {}) {
  const ws = new WebSocketImpl(base.replace(/^http/, 'ws') + '/hashcod-agent/term');
  const send = m => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };
  ws.onopen = () => send(session ? { type: 'auth', token, cols, rows, session } : { type: 'auth', token, cols, rows, persist });
  ws.onmessage = ev => {
    let m; try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)); } catch { return; }
    if (m.type === 'ready') onReady?.(m.backend, { session: m.session, resumed: !!m.resumed });
    else if (m.type === 'output') onOutput?.(m.data, !!m.replay);
    else if (m.type === 'exit') onExit?.(m.code);
  };
  ws.onclose = ev => onClose?.(ev.code);
  ws.onerror = () => {};
  return {
    send: data => send({ type: 'input', data }),
    resize: (c, r) => send({ type: 'resize', cols: c, rows: r }),
    close: () => { try { ws.close(1000, 'client'); } catch { /* already closed */ } },
    end: () => { send({ type: 'end' }); },
  };
}
