// Cliente de /api/notes/* (Caddy → puerta en el gateway de Rust → motor en Go por https con TLS mutuo). Mismo origen, con la cookie de sesión.
import type { AuditReport, DiffLine, Head, Page, SearchHit, Version, VideoMeta, Workspace } from './types';

export class NotesError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
  get signedOut(): boolean { return this.status === 401; }
}

const BASE = '/api/notes';

async function call<T>(path: string, init: RequestInit & { json?: unknown } = {}, timeoutMs = 20000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const headers: Record<string, string> = { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' };
  let body = init.body;
  if (init.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(init.json); }
  try {
    const res = await fetch(BASE + path, { ...init, body, headers, credentials: 'same-origin', cache: 'no-store', signal: init.signal ?? ctrl.signal });
    if (res.headers.get('Content-Type')?.includes('application/zip')) return (await res.blob()) as unknown as T;
    let data: { ok?: boolean; error?: string } & Record<string, unknown> = {};
    try { data = await res.json(); } catch { /* respuesta sin JSON */ }
    if (!res.ok || data.ok === false) {
      const fallback = res.status === 401 ? 'Inicia sesión en tu cuenta de Hashcod para usar Notas.'
        : res.status === 502 || res.status === 503 ? 'Notas no está disponible en este momento. Vuelve a intentarlo en un minuto.'
        : 'No se pudo completar la acción.';
      throw new NotesError(typeof data.error === 'string' && data.error ? data.error : fallback, res.status);
    }
    return data as T;
  } catch (e) {
    if (e instanceof NotesError) throw e;
    throw new NotesError(ctrl.signal.aborted ? 'La conexión tardó demasiado.' : 'Sin conexión con la plataforma.', 0);
  } finally {
    clearTimeout(timer);
  }
}

const q = (o: Record<string, string>) => '?' + new URLSearchParams(o).toString();

export const notesApi = {
  workspace: () => call<Workspace & { ok: true }>('/workspace'),
  page: (id: string) => call<{ page: Page; head: Head }>('/page' + q({ id })),
  save: (page: Page) => call<{ page: Page; head: Head }>('/page', { method: 'PUT', json: { page } }),
  purge: (id: string) => call<{ purged: string[] }>('/purge', { method: 'POST', json: { id } }),
  history: (page: string) => call<{ versions: Version[] }>('/history' + q({ page, limit: '80' })),
  version: (id: string, page: string) => call<{ page: Page }>('/version' + q({ id, page })),
  restore: (version: string, page: string) => call<{ page: Page; head: Head }>('/restore', { method: 'POST', json: { version, page } }),
  rollback: (version: string) => call<{ head: Head }>('/rollback', { method: 'POST', json: { version } }),
  diff: (version: string, page: string) => call<{ diff: DiffLine[] }>('/diff' + q({ version, page })),
  search: (text: string, signal?: AbortSignal) => call<{ hits: SearchHit[]; engine: 'rust-bm25' | 'go-simple' }>('/search' + q({ q: text }), { signal }),
  importMarkdown: (id: string, title: string, markdown: string, parent = '') => call<{ page: Page }>('/import', { method: 'POST', json: { id, title, parent, markdown } }),
  audit: () => call<{ audit: AuditReport }>('/audit', {}, 40000),
  exportZip: () => call<Blob>('/export', { method: 'POST', json: {} }, 60000),
  video: (url: string) => call<{ video: VideoMeta | null; complete: boolean }>('/embed' + q({ url }), {}, 30000),
  events: () => call<{ subscribers: Array<{ name: string; topic: string; processed: number; retried: number; failed: number; queued: number }>; deadLetters: number }>('/events'),
};
