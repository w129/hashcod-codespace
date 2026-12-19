// Operaciones puras sobre la lista de bloques (sin React ni DOM): las prueba `bun test` (blocks.test.ts).
import type { Block, BlockType, Color, Page } from './types';
import { fromPlain, plain } from './rich';

let counter = 0;
/** Id corto y único (cabe en el patrón del motor: [A-Za-z0-9_-]{1,40}). */
export function newId(prefix = 'b'): string {
  counter = (counter + 1) % 1679616;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${rand}`.slice(0, 40);
}

export const LIST_TYPES: ReadonlySet<BlockType> = new Set(['bullet', 'number', 'todo', 'toggle']);
export const TEXT_TYPES: ReadonlySet<BlockType> = new Set(['text', 'h1', 'h2', 'h3', 'th1', 'th2', 'th3', 'bullet', 'number', 'todo', 'toggle', 'quote', 'callout']);
/** Bloques que se pliegan: el desplegable y los títulos desplegables. Sus hijos son los bloques con más sangría debajo. */
export const FOLD_TYPES: ReadonlySet<BlockType> = new Set(['toggle', 'th1', 'th2', 'th3']);
/** Títulos (normales y desplegables), en orden de nivel: los usa la tabla de contenido. */
export const HEADING_LEVEL: Partial<Record<BlockType, 1 | 2 | 3>> = { h1: 1, h2: 2, h3: 3, th1: 1, th2: 2, th3: 3 };

/** Tabla nueva: 3 columnas × 3 filas, con la primera como encabezado. */
export const emptyTable = (): string[][] => [['', '', ''], ['', '', ''], ['', '', '']];
export const MAX_TABLE_ROWS = 100;
export const MAX_TABLE_COLS = 20;

const PLAIN_TYPES: ReadonlySet<BlockType> = new Set(['code', 'equation']);

export function block(type: BlockType = 'text', extra: Partial<Block> = {}): Block {
  const base: Block = { id: newId(), type };
  if (TEXT_TYPES.has(type)) base.rich = [];
  if (PLAIN_TYPES.has(type)) base.text = '';
  if (FOLD_TYPES.has(type)) base.open = true;
  if (type === 'table') { base.rows = emptyTable(); base.header = true; }
  return { ...base, ...extra };
}

export function newPage(extra: Partial<Page> = {}): Page {
  const now = Date.now();
  return { id: newId('p'), kind: 'page', title: '', order: now, created: now, updated: now, blocks: [block()], ...extra };
}

/** Atajos de Markdown al escribir un espacio al principio del bloque (como en Notion). */
export function shortcutFor(prefix: string): { type: BlockType; checked?: boolean } | null {
  switch (prefix) {
    case '#': return { type: 'h1' };
    case '##': return { type: 'h2' };
    case '###': return { type: 'h3' };
    case '-': case '*': case '+': return { type: 'bullet' };
    case '[]': case '[ ]': return { type: 'todo', checked: false };
    case '[x]': return { type: 'todo', checked: true };
    case '>': return { type: 'toggle' };
    case '"': case '|': return { type: 'quote' };
    case '!': return { type: 'callout' };
    default: return /^\d{1,3}[.)]$/.test(prefix) ? { type: 'number' } : null;
  }
}

/** Índice de un bloque por id (−1 si no está). */
export const indexOf = (blocks: readonly Block[], id: string): number => blocks.findIndex(b => b.id === id);

export function update(blocks: readonly Block[], id: string, patch: Partial<Block>): Block[] {
  return blocks.map(b => (b.id === id ? { ...b, ...patch } : b));
}

export function insertAfter(blocks: readonly Block[], id: string | null, nb: Block): Block[] {
  const i = id === null ? -1 : indexOf(blocks, id);
  const out = blocks.slice();
  out.splice(i + 1, 0, nb);
  return out;
}

/** Al partir un bloque con Enter: el nuevo hereda el tipo si es de lista, y la sangría. Una lista vacía se convierte en texto. */
export function splitType(b: Block): BlockType {
  return LIST_TYPES.has(b.type) ? b.type : 'text';
}

export function remove(blocks: readonly Block[], id: string): Block[] {
  const out = blocks.filter(b => b.id !== id);
  return out.length ? out : [block()];
}

/** Hijos de un bloque: los que siguen con más sangría. */
export function childrenRange(blocks: readonly Block[], i: number): [number, number] {
  const base = blocks[i]?.indent ?? 0;
  let j = i + 1;
  while (j < blocks.length && (blocks[j].indent ?? 0) > base) j++;
  return [i + 1, j];
}

/** Bloques visibles: los hijos de un desplegable cerrado no se muestran. */
export function visible(blocks: readonly Block[]): Block[] {
  const out: Block[] = [];
  for (let i = 0; i < blocks.length; i++) {
    out.push(blocks[i]);
    if (FOLD_TYPES.has(blocks[i].type) && !blocks[i].open) i = childrenRange(blocks, i)[1] - 1;
  }
  return out;
}

export function indent(blocks: readonly Block[], id: string, delta: 1 | -1): Block[] {
  const i = indexOf(blocks, id);
  if (i < 0) return blocks.slice();
  const cur = blocks[i].indent ?? 0;
  const prev = i > 0 ? blocks[i - 1].indent ?? 0 : -1;
  const next = delta > 0 ? Math.min(cur + 1, prev + 1, 8) : Math.max(cur - 1, 0);
  if (next === cur) return blocks.slice();
  // El bloque arrastra a sus hijos.
  const [s, e] = childrenRange(blocks, i);
  const d = next - cur;
  return blocks.map((b, k) => (k === i || (k >= s && k < e) ? { ...b, indent: Math.max(0, Math.min(8, (b.indent ?? 0) + d)) } : b));
}

/** Mueve un bloque (con sus hijos) antes del bloque `beforeId` (null = al final). */
export function move(blocks: readonly Block[], id: string, beforeId: string | null): Block[] {
  const i = indexOf(blocks, id);
  if (i < 0 || id === beforeId) return blocks.slice();
  const [, e] = childrenRange(blocks, i);
  const group = blocks.slice(i, e);
  if (beforeId && group.some(b => b.id === beforeId)) return blocks.slice();
  const rest = [...blocks.slice(0, i), ...blocks.slice(e)];
  const at = beforeId === null ? rest.length : indexOf(rest, beforeId);
  if (at < 0) return blocks.slice();
  // La sangría se ajusta al lugar nuevo: nunca más de uno por encima del bloque de arriba.
  const above = at > 0 ? rest[at - 1].indent ?? 0 : -1;
  const shift = Math.min(0, above + 1 - (group[0].indent ?? 0));
  const moved = shift ? group.map(b => ({ ...b, indent: Math.max(0, (b.indent ?? 0) + shift) })) : group;
  return [...rest.slice(0, at), ...moved, ...rest.slice(at)];
}

export function duplicate(blocks: readonly Block[], id: string): Block[] {
  const i = indexOf(blocks, id);
  if (i < 0) return blocks.slice();
  const [, e] = childrenRange(blocks, i);
  const copies = blocks.slice(i, e).map(b => ({ ...b, id: newId() }));
  return [...blocks.slice(0, e), ...copies, ...blocks.slice(e)];
}

export function turnInto(blocks: readonly Block[], id: string, type: BlockType): Block[] {
  return blocks.map(b => {
    if (b.id !== id) return b;
    const nb: Block = { ...b, type };
    if (type !== 'todo') delete nb.checked;
    if (type === 'callout' && !nb.icon) nb.icon = '💡';
    if (FOLD_TYPES.has(type) && nb.open === undefined) nb.open = true;
    if (type === 'table' && !nb.rows) { nb.rows = emptyTable(); nb.header = true; }
    if (type !== 'table') { delete nb.rows; delete nb.header; }
    // El texto cambia de forma: con formato (rich) ↔ plano (código, ecuación). Otros tipos (separador, imagen…) no llevan texto.
    const text = PLAIN_TYPES.has(b.type) ? b.text ?? '' : plain(b.rich);
    delete nb.rich;
    delete nb.text;
    if (PLAIN_TYPES.has(type)) nb.text = text;
    else if (TEXT_TYPES.has(type)) nb.rich = PLAIN_TYPES.has(b.type) ? fromPlain(text) : (b.rich ?? []).map(s => ({ ...s }));
    return nb;
  });
}

export function setColor(blocks: readonly Block[], id: string, color: Color | ''): Block[] {
  return update(blocks, id, { color });
}

/** Número de cada bloque de lista numerada (se reinicia al cambiar de tipo o de sangría). */
export function numbering(blocks: readonly Block[]): Map<string, number> {
  const out = new Map<string, number>();
  const counters: number[] = [];
  for (const b of blocks) {
    const lvl = b.indent ?? 0;
    counters.length = Math.min(counters.length, lvl + 1);
    if (b.type === 'number') {
      counters[lvl] = (counters[lvl] ?? 0) + 1;
      out.set(b.id, counters[lvl]);
    } else {
      counters[lvl] = 0;
    }
  }
  return out;
}

/** Marcador de lista según la sangría: 1. a. i. para numeradas, • ◦ ▪ para viñetas (como Notion). */
export function marker(type: BlockType, n: number, level: number): string {
  if (type === 'bullet') return ['•', '◦', '▪'][level % 3];
  const style = level % 3;
  if (style === 1) return `${toAlpha(n)}.`;
  if (style === 2) return `${toRoman(n)}.`;
  return `${n}.`;
}

function toAlpha(n: number): string {
  let s = '';
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(97 + ((x - 1) % 26)) + s;
  return s;
}

function toRoman(n: number): string {
  const map: Array<[number, string]> = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
  let s = '';
  let x = n;
  for (const [v, r] of map) while (x >= v) { s += r; x -= v; }
  return s;
}

/** Texto pegado con varias líneas → bloques, reconociendo los mismos atajos de Markdown. */
export function blocksFromPlainText(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const out: Block[] = [];
  let code: string[] | null = null;
  let lang = '';
  for (const raw of lines) {
    if (code) {
      if (/^\s*```/.test(raw)) { out.push(block('code', { text: code.join('\n'), lang })); code = null; continue; }
      code.push(raw);
      continue;
    }
    const fence = /^\s*```\s*([a-z0-9+#.-]{0,24})\s*$/i.exec(raw);
    if (fence) { code = []; lang = fence[1].toLowerCase(); continue; }
    const lead = /^(\s*)/.exec(raw)?.[1].replace(/\t/g, '    ').length ?? 0;
    const line = raw.trim();
    if (!line) continue;
    if (line === '---' || line === '***') { out.push(block('divider')); continue; }
    const m = /^(\S+)\s+(.*)$/.exec(line);
    const sc = m ? shortcutFor(m[1]) : null;
    if (m && sc) {
      out.push(block(sc.type, { rich: fromPlain(m[2]), indent: Math.min(8, Math.floor(lead / 2)), ...(sc.checked !== undefined ? { checked: sc.checked } : {}) }));
    } else {
      out.push(block('text', { rich: fromPlain(line) }));
    }
  }
  if (code) out.push(block('code', { text: code.join('\n'), lang }));
  return out;
}

/** Árbol de páginas para la barra lateral. */
export interface TreeNode<T extends { id: string; parent?: string; order: number }> { item: T; children: TreeNode<T>[] }

export function tree<T extends { id: string; parent?: string; order: number }>(items: readonly T[]): TreeNode<T>[] {
  const ids = new Set(items.map(i => i.id));
  const by = new Map<string, TreeNode<T>[]>();
  for (const it of items) {
    const key = it.parent && ids.has(it.parent) && it.parent !== it.id ? it.parent : '';
    const list = by.get(key) ?? [];
    list.push({ item: it, children: [] });
    by.set(key, list);
  }
  const seen = new Set<string>();
  const build = (key: string, depth: number): TreeNode<T>[] => {
    const list = (by.get(key) ?? []).sort((a, b) => a.item.order - b.item.order);
    const out: TreeNode<T>[] = [];
    for (const n of list) {
      if (seen.has(n.item.id) || depth > 32) continue;
      seen.add(n.item.id);
      n.children = build(n.item.id, depth + 1);
      out.push(n);
    }
    return out;
  };
  return build('', 0);
}

/** Ruta de migas: de la raíz a la página. */
export function breadcrumbs<T extends { id: string; parent?: string }>(items: readonly T[], id: string): T[] {
  const by = new Map(items.map(i => [i.id, i] as const));
  const out: T[] = [];
  for (let cur = by.get(id), n = 0; cur && n < 32; cur = cur.parent ? by.get(cur.parent) : undefined, n++) out.unshift(cur);
  return out;
}

/** Hora relativa en español: «hace 3 min», «ayer», «12 dic». */
export function relTime(ms: number, now = Date.now()): string {
  const s = Math.round((now - ms) / 1000);
  if (s < 45) return 'hace un momento';
  const m = Math.round(s / 60);
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24);
  if (d === 1) return 'ayer';
  if (d < 7) return `hace ${d} días`;
  return new Date(ms).toLocaleDateString('es', { day: 'numeric', month: 'short', year: new Date(ms).getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric' });
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes) || 0)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = bytes / 1024, u = 0;
  while (v >= 1024 && u < units.length - 1) { v /= 1024; u++; }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[u]}`;
}

/** Códigos por día de los últimos `days` días (para el gráfico de barras de la página de Códigos). */
export function codesPerDay(created: readonly number[], days: number, now = Date.now()): Array<{ day: number; count: number }> {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const first = start.getTime() - (days - 1) * 86400000;
  const out = Array.from({ length: days }, (_, i) => ({ day: first + i * 86400000, count: 0 }));
  for (const t of created) {
    const i = Math.floor((t - first) / 86400000);
    if (i >= 0 && i < days) out[i].count++;
  }
  return out;
}

/** Enlace de vídeo → reproductor (las mismas reglas que ParseVideoURL en notes-engine/tools.go: solo https de YouTube o Vimeo). */
export interface VideoRef { provider: 'youtube' | 'vimeo'; id: string; url: string; embed: string; thumb: string }
const VIDEO_HOSTS: Record<string, 'youtube' | 'vimeo'> = {
  'youtube.com': 'youtube', 'www.youtube.com': 'youtube', 'm.youtube.com': 'youtube', 'youtu.be': 'youtube',
  'vimeo.com': 'vimeo', 'www.vimeo.com': 'vimeo', 'player.vimeo.com': 'vimeo',
};
export function parseVideo(raw: string): VideoRef | null {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return null;
  const provider = VIDEO_HOSTS[u.hostname.toLowerCase()];
  if (provider === 'youtube') {
    let id = '';
    if (u.hostname.toLowerCase() === 'youtu.be') id = u.pathname.replace(/^\/+|\/+$/g, '');
    else if (/^\/(shorts|embed)\//.test(u.pathname)) id = u.pathname.split('/')[2] ?? '';
    else id = u.searchParams.get('v') ?? '';
    if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
    return { provider, id, url: `https://www.youtube.com/watch?v=${id}`, embed: `https://www.youtube-nocookie.com/embed/${id}`, thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` };
  }
  if (provider === 'vimeo') {
    const id = u.pathname.replace(/^\/+|\/+$/g, '').split('/').pop() ?? '';
    if (!/^\d{1,12}$/.test(id)) return null;
    return { provider, id, url: `https://vimeo.com/${id}`, embed: `https://player.vimeo.com/video/${id}`, thumb: '' };
  }
  return null;
}

/** Portadas: degradados y tramas propios (el motor acepta gradient:/pattern:/color: y nada más; nunca una URL). */
export const COVERS = [
  'gradient:aurora', 'gradient:ocean', 'gradient:dusk', 'gradient:forest', 'gradient:sand', 'gradient:ink',
  'pattern:dots', 'pattern:grid', 'pattern:lines', 'color:blue', 'color:green', 'color:gray',
] as const;
/** Portada estable para tarjetas sin portada elegida (misma página → misma trama). */
export function defaultCover(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return COVERS[h % 6];
}
export const coverClass = (cover: string): string => 'hnt-cover--' + cover.replace(':', '-');

// ---------------------------------------------------------------- tabla simple (operaciones puras)

/** Cambia una celda. */
export function setCell(rows: readonly string[][], r: number, c: number, value: string): string[][] {
  return rows.map((row, i) => (i === r ? row.map((v, j) => (j === c ? value : v)) : row.slice()));
}

/** Agrega una fila vacía después de `after` (−1 = arriba del todo). */
export function addRow(rows: readonly string[][], after: number): string[][] {
  if (rows.length >= MAX_TABLE_ROWS) return rows.map(r => r.slice());
  const cols = Math.max(1, ...rows.map(r => r.length));
  const out = rows.map(r => r.slice());
  out.splice(after + 1, 0, Array.from({ length: cols }, () => ''));
  return out;
}

/** Agrega una columna vacía después de `after`. */
export function addCol(rows: readonly string[][], after: number): string[][] {
  if (Math.max(0, ...rows.map(r => r.length)) >= MAX_TABLE_COLS) return rows.map(r => r.slice());
  return rows.map(r => { const n = r.slice(); n.splice(after + 1, 0, ''); return n; });
}

/** Quita una fila (siempre queda al menos una). */
export function removeRow(rows: readonly string[][], r: number): string[][] {
  return rows.length <= 1 ? rows.map(x => x.slice()) : rows.filter((_, i) => i !== r).map(x => x.slice());
}

/** Quita una columna (siempre queda al menos una). */
export function removeCol(rows: readonly string[][], c: number): string[][] {
  return Math.max(0, ...rows.map(r => r.length)) <= 1 ? rows.map(x => x.slice()) : rows.map(r => r.filter((_, j) => j !== c));
}

/** Entradas de la tabla de contenido: los títulos de la página, en orden. */
export function tocEntries(blocks: readonly Block[]): Array<{ id: string; level: 1 | 2 | 3; text: string }> {
  const out: Array<{ id: string; level: 1 | 2 | 3; text: string }> = [];
  for (const b of blocks) {
    const level = HEADING_LEVEL[b.type];
    if (level) out.push({ id: b.id, level, text: plain(b.rich) });
  }
  return out;
}

/** Copia de una página con ids nuevos. Las subpáginas no se copian: en la copia quedan como enlaces a la página original. */
export function duplicatePage(p: Page): Page {
  const now = Date.now();
  return {
    ...p, id: newId('p'), title: p.title ? `${p.title} (copia)` : '', favorite: false, trashed: false, locked: false,
    order: now, created: now, updated: now, codes: undefined, kind: 'page',
    blocks: p.blocks.map(b => ({ ...b, id: newId(), ...(b.type === 'page' ? { type: 'link' as const } : {}) })),
  };
}
