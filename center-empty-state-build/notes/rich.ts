// Texto con formato de Notas como datos tipados (Span[]), nunca HTML. Son los mismos campos que Span en notes-engine/rich.go.
// Todo es puro y se prueba con `bun test` (rich.test.ts), salvo fromDom / renderInto, que leen y escriben el DOM del bloque
// editable con nodos de texto y elementos creados a mano (sin innerHTML: no hay nada que inyectar).
import type { Color } from './types';

export type Mark = 'b' | 'i' | 'u' | 's' | 'code';
export const MARKS: readonly Mark[] = ['b', 'i', 'u', 's', 'code'];

export interface Span {
  t: string;
  b?: boolean;
  i?: boolean;
  u?: boolean;
  s?: boolean;
  code?: boolean;
  color?: Color | '';
  href?: string;
}

export type Rich = readonly Span[];

const COLOR_RE = /^(gray|brown|orange|yellow|green|blue|purple|pink|red)(_bg)?$/;

export function safeHref(v: string): boolean {
  const l = v.trim().toLowerCase();
  return (l.startsWith('https://') || l.startsWith('mailto:') || l.startsWith('#')) && v.length <= 2048 && !/[\s\0"'<>`]/.test(v);
}

export function safeUrl(v: string): boolean {
  return /^https:\/\//i.test(v) && v.length <= 2048 && !/[\s\0"'<>`]/.test(v);
}

/** Copia limpia de un trozo: sin banderas en false, sin color «default», sin enlaces no permitidos. */
function clean(s: Span, t = s.t): Span {
  const o: Span = { t };
  for (const m of MARKS) if (s[m]) o[m] = true;
  if (s.color && COLOR_RE.test(s.color)) o.color = s.color;
  if (s.href && safeHref(s.href)) o.href = s.href;
  return o;
}

const sameFormat = (a: Span, b: Span): boolean =>
  MARKS.every(m => !a[m] === !b[m]) && (a.color || '') === (b.color || '') && (a.href || '') === (b.href || '');

/** Quita trozos vacíos y une los seguidos con el mismo formato (como normalizeRich en Go). */
export function normalize(spans: Rich): Span[] {
  const out: Span[] = [];
  for (const raw of spans) {
    if (!raw.t) continue;
    const s = clean(raw);
    const last = out[out.length - 1];
    if (last && sameFormat(last, s)) last.t += s.t;
    else out.push(s);
  }
  return out;
}

export const plain = (spans: Rich | undefined): string => (spans ?? []).map(s => s.t).join('');
export const length = (spans: Rich | undefined): number => (spans ?? []).reduce((n, s) => n + s.t.length, 0);
export const fromPlain = (text: string): Span[] => (text ? [{ t: text }] : []);
export const equal = (a: Rich | undefined, b: Rich | undefined): boolean => JSON.stringify(normalize(a ?? [])) === JSON.stringify(normalize(b ?? []));

/** Trozos entre dos posiciones (en unidades de texto, como String.slice). */
export function slice(spans: Rich, start: number, end = Infinity): Span[] {
  const out: Span[] = [];
  let pos = 0;
  for (const s of spans) {
    const a = Math.max(start, pos), b = Math.min(end, pos + s.t.length);
    if (b > a) out.push(clean(s, s.t.slice(a - pos, b - pos)));
    pos += s.t.length;
  }
  return normalize(out);
}

export const split = (spans: Rich, at: number): [Span[], Span[]] => [slice(spans, 0, at), slice(spans, at)];
export const concat = (...parts: Rich[]): Span[] => normalize(parts.flat());
export const removeRange = (spans: Rich, start: number, end: number): Span[] => concat(slice(spans, 0, start), slice(spans, end));

/** Inserta texto en una posición con el formato del carácter anterior (como al escribir). */
export function insertText(spans: Rich, at: number, text: string): Span[] {
  const [a, b] = split(spans, at);
  const fmt = a[a.length - 1] ?? b[0] ?? { t: '' };
  return concat(a, [clean(fmt, text)], b);
}

/** Aplica un cambio de formato a cada trozo del rango. */
function mapRange(spans: Rich, start: number, end: number, fn: (s: Span) => Span): Span[] {
  if (end <= start) return normalize(spans);
  return concat(slice(spans, 0, start), slice(spans, start, end).map(s => clean(fn(s))), slice(spans, end));
}

/** ¿Todo el rango tiene la marca? (decide si el botón la pone o la quita) */
export function hasMark(spans: Rich, start: number, end: number, mark: Mark): boolean {
  const part = slice(spans, start, end);
  return part.length > 0 && part.every(s => s[mark]);
}

export function toggleMark(spans: Rich, start: number, end: number, mark: Mark): Span[] {
  const on = !hasMark(spans, start, end, mark);
  return mapRange(spans, start, end, s => ({ ...s, [mark]: on }));
}

export const setColor = (spans: Rich, start: number, end: number, color: Color | ''): Span[] =>
  mapRange(spans, start, end, s => ({ ...s, color: color === 'default' ? '' : color }));

export const setLink = (spans: Rich, start: number, end: number, href: string): Span[] =>
  mapRange(spans, start, end, s => ({ ...s, href: href && safeHref(href) ? href : '' }));

/** Formato común del rango, para encender los botones de la barra. */
export function formatOf(spans: Rich, start: number, end: number): { marks: Record<Mark, boolean>; color: string; href: string } {
  const part = slice(spans, start, end);
  const marks = Object.fromEntries(MARKS.map(m => [m, part.length > 0 && part.every(s => s[m])])) as Record<Mark, boolean>;
  const color = part.length && part.every(s => (s.color || '') === (part[0].color || '')) ? part[0].color || '' : '';
  const href = part.length && part.every(s => (s.href || '') === (part[0].href || '')) ? part[0].href || '' : '';
  return { marks, color, href };
}

// ---- DOM del bloque editable ----

type Fmt = Omit<Span, 't'>;

/** Lee el DOM del bloque editable (lo que el navegador dejó al escribir) y lo convierte en trozos. */
export function fromDom(root: HTMLElement): Span[] {
  const out: Span[] = [];
  const walk = (node: Node, fmt: Fmt, first: boolean): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      out.push({ t: (node as Text).data.replace(/\u00a0/g, ' ').replace(/\u200b/g, ''), ...fmt });
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName;
    if (tag === 'BR') { out.push({ t: '\n', ...fmt }); return; }
    // Un <div>/<p> que mete el navegador empieza en una línea nueva.
    if ((tag === 'DIV' || tag === 'P') && !first) out.push({ t: '\n', ...fmt });
    const f: Fmt = { ...fmt };
    if (tag === 'B' || tag === 'STRONG') f.b = true;
    if (tag === 'I' || tag === 'EM') f.i = true;
    if (tag === 'U') f.u = true;
    if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') f.s = true;
    if (tag === 'CODE') f.code = true;
    if (tag === 'MARK' && el.dataset.color && COLOR_RE.test(el.dataset.color)) f.color = el.dataset.color as Color;
    if (tag === 'A') { const h = el.getAttribute('href') ?? ''; if (safeHref(h)) f.href = h; }
    const st = el.style;
    if (st) {
      if (st.fontWeight === 'bold' || Number(st.fontWeight) >= 600) f.b = true;
      if (st.fontStyle === 'italic') f.i = true;
      if (st.textDecorationLine?.includes('line-through') || st.textDecoration?.includes('line-through')) f.s = true;
      if (st.textDecorationLine?.includes('underline') || st.textDecoration?.includes('underline')) f.u = true;
    }
    el.childNodes.forEach((c, k) => walk(c, f, first && k === 0));
  };
  root.childNodes.forEach((c, k) => walk(c, {}, k === 0));
  // El <br> final solo sirve para que se vea una línea vacía al final: no es texto.
  const last = root.lastChild;
  if (last && last.nodeName === 'BR') {
    const tail = out[out.length - 1];
    if (tail && tail.t.endsWith('\n')) tail.t = tail.t.slice(0, -1);
  }
  return normalize(out);
}

/** Pinta los trozos dentro del bloque editable creando nodos (nunca innerHTML). */
export function renderInto(root: HTMLElement, spans: Rich): void {
  const doc = root.ownerDocument;
  const frag = doc.createDocumentFragment();
  for (const s of normalize(spans)) {
    let host: Node = frag;
    const wrap = (tag: string, setup?: (el: HTMLElement) => void): void => {
      const el = doc.createElement(tag);
      setup?.(el);
      host.appendChild(el);
      host = el;
    };
    if (s.href) wrap('a', el => { el.setAttribute('href', s.href!); el.setAttribute('rel', 'noopener noreferrer'); el.setAttribute('target', '_blank'); });
    if (s.color) wrap('mark', el => { el.dataset.color = s.color!; });
    if (s.b) wrap('b');
    if (s.i) wrap('i');
    if (s.u) wrap('u');
    if (s.s) wrap('s');
    if (s.code) wrap('code');
    s.t.split('\n').forEach((line, k) => {
      if (k > 0) host.appendChild(doc.createElement('br'));
      if (line) host.appendChild(doc.createTextNode(line));
    });
  }
  if (plain(spans).endsWith('\n')) frag.appendChild(doc.createElement('br'));
  root.replaceChildren(frag);
}
