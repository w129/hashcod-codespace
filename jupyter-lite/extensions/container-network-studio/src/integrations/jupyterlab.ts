// Files of the user's Jupyter (JupyterLite keeps them in the browser; a local JupyterLab on disk) through the official Contents
// API: projects (*.cnsnet.json), exported CNI lists, scenarios and diagnostic reports. Paths are always relative to the file
// browser root and never contain "..".
import type { JupyterFrontEnd } from '@jupyterlab/application';
import type { Contents } from '@jupyterlab/services';

export function safePath(p: string): string | null {
  const t = String(p || '').trim().replace(/^\/+/, '');
  if (!t || t.length > 240 || t.split('/').some(x => !x || x === '..' || x === '.') || /[\\\x00-\x1f]/.test(t)) return null;
  return t;
}
export function safeName(s: string, fallback = 'red'): string { return (String(s || '').normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)) || fallback; }

export class Files {
  constructor(private app: JupyterFrontEnd) {}
  private get c(): Contents.IManager { return this.app.serviceManager.contents; }
  async ensureDir(dir: string): Promise<void> {
    let cur = '';
    for (const part of dir.split('/')) {
      cur = cur ? `${cur}/${part}` : part;
      try { await this.c.get(cur, { content: false }); }
      catch { const m = await this.c.newUntitled({ type: 'directory', path: cur.split('/').slice(0, -1).join('/') }); await this.c.rename(m.path, cur); }
    }
  }
  async write(path: string, text: string): Promise<string> {
    const p = safePath(path); if (!p) throw new Error('Ruta no válida.');
    const dir = p.split('/').slice(0, -1).join('/');
    if (dir) await this.ensureDir(dir);
    await this.c.save(p, { type: 'file', format: 'text', content: text });
    return p;
  }
  async read(path: string): Promise<string> {
    const p = safePath(path); if (!p) throw new Error('Ruta no válida.');
    const m = await this.c.get(p, { type: 'file', format: 'text', content: true });
    return typeof m.content === 'string' ? m.content : JSON.stringify(m.content);
  }
  async exists(path: string): Promise<boolean> { try { await this.c.get(path, { content: false }); return true; } catch { return false; } }
  async list(dir: string, suffix: string): Promise<string[]> {
    try { const m = await this.c.get(dir, { content: true }); return (m.content as Contents.IModel[]).filter(x => x.type !== 'directory' && x.name.endsWith(suffix)).map(x => x.path).sort(); }
    catch { return []; }
  }
  open(path: string): void { void this.app.commands.execute('docmanager:open', { path }); }
}
