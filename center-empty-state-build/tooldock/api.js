// Cliente de /api/toolbook (toolbook-dock-api.php): la dock de cada cuenta, guardada en el servidor.
const HEADERS = { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' };

export class DockError extends Error {
  constructor(message, code = '', status = 0, dock = null) { super(message); this.code = code; this.status = status; this.dock = dock; }
}

async function request(method, body) {
  let r;
  try {
    r = await fetch('/api/toolbook', { method, credentials: 'same-origin', cache: 'no-store',
      headers: body ? { ...HEADERS, 'Content-Type': 'application/json' } : HEADERS, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new DockError('Sin conexión. Revisa tu internet e intenta de nuevo.', 'offline');
  }
  const data = await r.json().catch(() => null);
  if (!r.ok || !data?.ok) {
    const session = /^platform_period/.test(String(data?.code || '')) || r.status === 401;
    throw new DockError(session ? 'Entra a la plataforma para usar tu tooldock.' : data?.error || 'Tu tooldock no respondió. Intenta de nuevo.',
      session ? 'session' : data?.code || '', r.status, Array.isArray(data?.items) ? data : null);
  }
  // una respuesta «ok» sin lista (proxy, caché o versión distinta del servidor) es un error con reintento, nunca una caída de la página
  if (!Array.isArray(data.items)) throw new DockError('Tu tooldock no respondió. Intenta de nuevo.', 'bad_response', r.status);
  return data;
}

export const loadDock = () => request('GET');
export const dockAction = body => request('POST', body);
export const avatarUrl = ownerId => `/api/toolbook/avatar?id=${encodeURIComponent(ownerId)}`;
