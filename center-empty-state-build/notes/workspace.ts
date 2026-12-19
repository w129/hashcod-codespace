// Funciones puras del espacio de notas (resúmenes, papelera, orden). Las prueba `bun test` (workspace.test.ts).
import { plain } from './rich';
import type { CodeRow, Page, Summary } from './types';

/** Resumen de una página como lo daría el motor (para no esperar a la red tras cada cambio). */
export function summaryOf(p: Page): Summary {
  let preview = '';
  for (const b of p.blocks) {
    if (b.type === 'code' || b.type === 'equation') continue;
    const t = plain(b.rich).trim();
    if (t) { preview = [...t].slice(0, 160).join(''); break; }
  }
  const s: Summary = { id: p.id, kind: p.kind, title: p.title, order: p.order, created: p.created, updated: p.updated, blocks: p.blocks.length };
  if (p.parent) s.parent = p.parent;
  if (p.icon) s.icon = p.icon;
  if (p.cover) s.cover = p.cover;
  if (p.favorite) s.favorite = true;
  if (p.trashed) s.trashed = true;
  if (preview) s.preview = preview;
  if (p.codes?.length) s.codes = p.codes.length;
  return s;
}

export function upsert(list: readonly Summary[], s: Summary): Summary[] {
  const i = list.findIndex(x => x.id === s.id);
  if (i < 0) return [...list, s];
  const out = list.slice();
  out[i] = s;
  return out;
}

/** ¿La página o alguna de sus madres está en la papelera? (sus hijas se esconden con ella) */
export function inTrash(list: readonly Summary[], id: string): boolean {
  const by = new Map(list.map(s => [s.id, s] as const));
  for (let cur = by.get(id), n = 0; cur && n < 40; cur = cur.parent ? by.get(cur.parent) : undefined, n++) if (cur.trashed) return true;
  return false;
}

/** Páginas visibles (fuera de la papelera) y las de la papelera (solo las que se mandaron ahí, no sus hijas). */
export function split(list: readonly Summary[]): { live: Summary[]; trash: Summary[] } {
  const live: Summary[] = [], trash: Summary[] = [];
  for (const s of list) {
    if (s.trashed) trash.push(s);
    else if (!inTrash(list, s.id)) live.push(s);
  }
  return { live, trash: trash.sort((a, b) => b.updated - a.updated) };
}

export type SortKey = 'updated' | 'created' | 'title';
export function sortPages(list: readonly Summary[], key: SortKey): Summary[] {
  const out = list.slice();
  if (key === 'title') out.sort((a, b) => (a.title || 'Sin título').localeCompare(b.title || 'Sin título', 'es', { sensitivity: 'base' }));
  else out.sort((a, b) => b[key] - a[key]);
  return out;
}

/** Ids de una página y de todas sus descendientes. */
export function descendants(list: readonly Summary[], id: string): string[] {
  const out = [id];
  for (let i = 0; i < out.length; i++) for (const s of list) if (s.parent === out[i] && !out.includes(s.id)) out.push(s.id);
  return out;
}

/** Estado de un código de Hashcod Send según su caducidad. */
export function codeState(c: CodeRow, now = Date.now()): { active: boolean; label: string } {
  if (!c.expires) return { active: true, label: 'Sin caducidad' };
  const left = c.expires - now;
  if (left <= 0) return { active: false, label: 'Caducado' };
  const h = Math.round(left / 3600000);
  if (h < 1) return { active: true, label: 'Caduca en menos de 1 h' };
  if (h < 48) return { active: true, label: `Caduca en ${h} h` };
  return { active: true, label: `Caduca en ${Math.round(h / 24)} días` };
}

export function titleFromFile(name: string): string {
  return name.replace(/\.(md|markdown|txt)$/i, '').replace(/[-_]+/g, ' ').trim().slice(0, 300) || 'Importado';
}
