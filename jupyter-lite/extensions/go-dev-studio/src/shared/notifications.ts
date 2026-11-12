// User-facing messages (JupyterLab notifications) and the diagnostic log: every error is also appended, with its details, to
// .godev/diagnostico.log in the file browser so it can be read after the fact.
import { Notification } from '@jupyterlab/apputils';
import type { Contents } from '@jupyterlab/services';

const LOG = '.godev/diagnostico.log';
let contents: Contents.IManager | null = null;
let queue: Promise<void> = Promise.resolve();

export function initDiagnostics(manager: Contents.IManager): void { contents = manager; }

/** Appends one line (timestamp, tool, message, details) to the diagnostic log. Never throws. */
export function logDiagnostic(tool: string, message: string, details?: unknown): void {
  if (!contents) return;
  const c = contents;
  const extra = details === undefined ? '' : ' · ' + (details instanceof Error ? (details.stack || details.message) : typeof details === 'string' ? details : JSON.stringify(details));
  const line = `${new Date().toISOString()} [${tool}] ${message}${extra}`.replace(/\n/g, '\n    ') + '\n';
  queue = queue.then(async () => {
    let old = '';
    try { await c.get('.godev', { content: false }); } catch { try { await c.save('.godev', { type: 'directory' }); } catch { /* directory creation unsupported: log stays in memory */ } }
    try { const f = await c.get(LOG, { content: true }); old = String(f.content ?? ''); } catch { /* first line */ }
    const kept = old.length > 200_000 ? old.slice(old.length - 150_000) : old;
    await c.save(LOG, { type: 'file', format: 'text', content: kept + line });
  }).catch(() => undefined);
}

export function notifyError(tool: string, message: string, details?: unknown): void {
  logDiagnostic(tool, message, details);
  Notification.error(`${tool}: ${message}`, { autoClose: 8000 });
}

export function notifyInfo(message: string): void { Notification.info(message, { autoClose: 4000 }); }
export function notifySuccess(message: string): void { Notification.success(message, { autoClose: 4000 }); }
