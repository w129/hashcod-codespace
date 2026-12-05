// GitDock en el MCSI: llamadas a /api/gitdock (con la sesión de la cuenta) y la bandeja sin conexión (docs/GITDOCK.md).
// La bandeja hace lo mismo que la cola «pendiente_de_subir» de gitdock (offlineSyncWorker.ts / sync_engine.py): si no hay red, lo
// guardado espera en este navegador y se sube solo cuando vuelve la conexión. Cada cambio lleva la huella de la versión sobre la que
// se hizo (base_sha256): si alguien la cambió mientras tanto, el servidor no la pisa y la bandeja lo marca como conflicto.
const API = '/api/gitdock';
const KEY = 'hgd-outbox-v1';

export class GitDockError extends Error {
  constructor(message, { code = '', status = 0, network = false } = {}) { super(message); this.code = code; this.status = status; this.network = network; }
}

export async function call(body) {
  let res;
  try {
    res = await fetch(API, { method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store',
      headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new GitDockError('Sin conexión con Hashcod.', { network: true });
  }
  let d = null;
  try { d = await res.json(); } catch { /* respuesta vacía o la página de error de un proxy */ }
  if (!res.ok || !d?.ok) {
    const gateway = [502, 503, 504].includes(res.status);
    const msg = d?.error || (res.status === 401 ? 'Inicia sesión en tu cuenta de Hashcod para usar GitDock.' : gateway ? 'Hashcod no responde ahora.' : 'GitDock no respondió. Intenta de nuevo.');
    throw new GitDockError(msg, { code: d?.code || (res.status === 401 ? 'login' : ''), status: res.status, network: gateway && !d?.code });
  }
  return d;
}

// ---- bandeja sin conexión (localStorage; cada cuenta ve solo lo suyo gracias a owner_tag)
const read = () => { try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const write = list => { try { localStorage.setItem(KEY, JSON.stringify(list)); return true; } catch { return false; } };

export function outboxList(tag) { return read().filter(e => e.tag === tag); }

/** Guarda un cambio para subirlo luego. Un cambio nuevo del mismo recurso reemplaza al anterior (se sube solo lo último). */
export function outboxAdd(tag, body, label) {
  const id = body?.resource?.id;
  const list = read().filter(e => !(e.tag === tag && e.id === id));
  const prev = read().find(e => e.tag === tag && e.id === id);
  // si ya había uno esperando, se conserva su versión de partida: el servidor compara contra lo que había antes de los dos cambios
  const base = prev ? prev.body.base_sha256 : body.base_sha256;
  list.push({ key: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, tag, id, label, at: Date.now(), body: { ...body, ...(base ? { base_sha256: base } : {}) } });
  if (!write(list)) throw new GitDockError('No hay espacio en este navegador para guardar el cambio sin conexión.');
}
export function outboxRemove(key) { write(read().filter(e => e.key !== key)); }
function outboxMark(key, patch) { write(read().map(e => (e.key === key ? { ...e, ...patch } : e))); }

/** Sube lo pendiente en orden. Se detiene si no hay red. Un conflicto se queda marcado para que la persona decida. */
export async function outboxFlush(tag, { force = '' } = {}) {
  let sent = 0, last = null;
  for (const e of outboxList(tag)) {
    if (e.conflict && e.key !== force) continue;
    const body = e.key === force ? { ...e.body, create: false, base_sha256: undefined } : e.body;
    try {
      last = await call(body);
      outboxRemove(e.key); sent++;
    } catch (err) {
      if (err.network) break;
      if (err.status === 409) { outboxMark(e.key, { conflict: err.message }); continue; }
      outboxMark(e.key, { conflict: err.message });
    }
  }
  return { sent, last, pending: outboxList(tag).length };
}
