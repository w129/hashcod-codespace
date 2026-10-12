// Visual builder: the site document, its sanitiser and its renderer. Pure functions with no imports, shared by the Edge Function (which refuses and
// normalises what it stores) and by the builder app in the browser (which edits and renders it), so both sides agree on what a valid site is.
//
// One builder element = one HTML tag. Everything a user can write is whitelisted: tags, attributes, style properties and their values. Nothing is
// ever interpolated as code: text is escaped, URLs are checked, styles are rebuilt from validated declarations. The page is plain HTML + CSS
// (cascade layers, media queries for tablet/mobile, :hover), with no scripts.

export type Style = Record<string, string>;
export type Styles = { base?: Style; tablet?: Style; mobile?: Style; hover?: Style };
export type Node = { id: string; t: string; text?: string; a?: Record<string, string>; s?: Styles; c?: Node[] };
export type Page = { id: string; name: string; slug: string; title: string; description: string; root: Node };
export type Tokens = { colors: Record<string, string>; font: string; radius: number; dark: boolean };
export type Note = { id: string; node: string; text: string; done: boolean; at: number };
export type Site = { v: 1; name: string; tokens: Tokens; pages: Page[]; notes?: Note[] };

export const LIMITS = Object.freeze({ pages: 20, nodes: 2500, depth: 30, text: 5000, bytes: 1_500_000, name: 80, sites: 20, versions: 3, notes: 60, noteText: 500 });
export const TAGS = Object.freeze(['section', 'div', 'header', 'footer', 'nav', 'main', 'article', 'aside', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'span', 'a', 'button', 'img', 'ul', 'ol', 'li', 'hr', 'blockquote', 'figure', 'figcaption', 'strong', 'em', 'details', 'summary', 'iframe']);
const VOID = new Set(['img', 'hr', 'iframe']);
const TEXT_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'span', 'a', 'button', 'li', 'blockquote', 'figcaption', 'strong', 'em', 'summary']);
export const BREAKPOINTS = Object.freeze({ tablet: 1024, mobile: 640 });         // max-width of the tablet / mobile overrides, like the hover state a per-element layer
export const FONTS: Record<string, string> = Object.freeze({
  system: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif', serif: 'Georgia, "Times New Roman", Times, serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', rounded: 'ui-rounded, "Hiragino Maru Gothic ProN", Quicksand, "Segoe UI", system-ui, sans-serif' });
export const COLOR_KEYS = Object.freeze(['primary', 'text', 'bg', 'surface', 'muted', 'accent']);
export const DEFAULT_TOKENS: Tokens = Object.freeze({ colors: { primary: '#2563eb', text: '#111827', bg: '#ffffff', surface: '#f3f4f6', muted: '#6b7280', accent: '#f59e0b' }, font: 'system', radius: 10, dark: false }) as Tokens;

/* ---------- value validators (return the normalised value or null) ---------- */
const LENGTH = /^(?:0|auto|-?\d{1,4}(?:\.\d{1,2})?(?:px|rem|em|%|vw|vh|ch)?)$/;
const COLOR = /^(?:#[0-9a-fA-F]{3,8}|transparent|currentColor|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(?:,\s*(?:0|1|0?\.\d{1,3})\s*)?\)|hsla?\(\s*\d{1,3}\s*,\s*\d{1,3}%\s*,\s*\d{1,3}%\s*(?:,\s*(?:0|1|0?\.\d{1,3})\s*)?\)|var\(--b-(?:primary|text|bg|surface|muted|accent)\))$/;
const length = (v: string) => (LENGTH.test(v) ? v : null);
const color = (v: string) => (COLOR.test(v) ? v : null);
const oneOf = (...allowed: string[]) => (v: string) => (allowed.includes(v) ? v : null);
const number = (min: number, max: number) => (v: string) => { const n = Number(v); return v !== '' && Number.isFinite(n) && n >= min && n <= max ? String(n) : null; };
const SHADOWS: Record<string, string> = { none: 'none', sm: '0 1px 3px rgba(0,0,0,.14)', md: '0 6px 18px rgba(0,0,0,.14)', lg: '0 18px 44px rgba(0,0,0,.2)' };
const border = (v: string) => { if (v === 'none') return v; const m = /^(\d{1,2}px) (solid|dashed|dotted) (.+)$/.exec(v); return m && color(m[3]) ? v : null; };
const gridColumns = (v: string) => { const m = /^repeat\((\d{1,2}), minmax\(0, 1fr\)\)$/.exec(v); return m && Number(m[1]) >= 1 && Number(m[1]) <= 12 ? v : /^(?:[1-9]\d?fr ?){1,12}$/.test(v) ? v : null; };
const ratio = (v: string) => (/^\d{1,2} ?\/ ?\d{1,2}$/.test(v) || v === 'auto' ? v : null);

export const PROPS: Record<string, [string, (v: string) => string | null]> = {
  display: ['display', oneOf('block', 'flex', 'grid', 'inline', 'inline-block', 'inline-flex', 'none')], flexDirection: ['flex-direction', oneOf('row', 'column', 'row-reverse', 'column-reverse')],
  flexWrap: ['flex-wrap', oneOf('wrap', 'nowrap')], justifyContent: ['justify-content', oneOf('flex-start', 'center', 'flex-end', 'space-between', 'space-around', 'space-evenly')],
  alignItems: ['align-items', oneOf('flex-start', 'center', 'flex-end', 'stretch', 'baseline')], alignSelf: ['align-self', oneOf('auto', 'flex-start', 'center', 'flex-end', 'stretch')],
  flex: ['flex', v => (/^(?:[0-9] [0-9] (?:auto|0|\d{1,3}%)|[0-9]|auto|none)$/.test(v) ? v : null)], gap: ['gap', length], gridTemplateColumns: ['grid-template-columns', gridColumns],
  padding: ['padding', v => (v.split(' ').length <= 4 && v.split(' ').every(p => length(p)) ? v : null)], paddingTop: ['padding-top', length], paddingRight: ['padding-right', length], paddingBottom: ['padding-bottom', length], paddingLeft: ['padding-left', length],
  margin: ['margin', v => (v.split(' ').length <= 4 && v.split(' ').every(p => length(p)) ? v : null)], marginTop: ['margin-top', length], marginRight: ['margin-right', length], marginBottom: ['margin-bottom', length], marginLeft: ['margin-left', length],
  width: ['width', length], maxWidth: ['max-width', length], minWidth: ['min-width', length], height: ['height', length], minHeight: ['min-height', length], aspectRatio: ['aspect-ratio', ratio],
  fontSize: ['font-size', length], fontWeight: ['font-weight', oneOf('300', '400', '500', '600', '700', '800', '900')], lineHeight: ['line-height', v => (number(0.8, 3)(v) ?? length(v))], letterSpacing: ['letter-spacing', length],
  textAlign: ['text-align', oneOf('left', 'center', 'right', 'justify')], textTransform: ['text-transform', oneOf('none', 'uppercase', 'lowercase', 'capitalize')], textDecoration: ['text-decoration', oneOf('none', 'underline')], fontStyle: ['font-style', oneOf('normal', 'italic')],
  color: ['color', color], backgroundColor: ['background-color', color], borderRadius: ['border-radius', length], border: ['border', border], boxShadow: ['box-shadow', v => (v in SHADOWS ? SHADOWS[v] : null)],
  position: ['position', oneOf('relative', 'absolute')], top: ['top', length], left: ['left', length], right: ['right', length], bottom: ['bottom', length],
  transform: ['transform', oneOf('none', 'translate(-50%, -50%)', 'translateX(-50%)')], overflowX: ['overflow-x', oneOf('hidden', 'visible', 'auto', 'scroll')],
  scrollSnapType: ['scroll-snap-type', oneOf('none', 'x mandatory')], scrollSnapAlign: ['scroll-snap-align', oneOf('start', 'center')],
  borderTop: ['border-top', border], borderBottom: ['border-bottom', border], borderLeft: ['border-left', border],
  opacity: ['opacity', number(0, 1)], objectFit: ['object-fit', oneOf('cover', 'contain', 'fill')], overflow: ['overflow', oneOf('hidden', 'visible', 'auto')], listStyle: ['list-style', oneOf('none', 'disc', 'decimal')], cursor: ['cursor', oneOf('pointer', 'default')],
};
export const SHADOW_KEYS = Object.keys(SHADOWS);

const ID = /^[a-z][a-z0-9_-]{1,31}$/, SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const URL_OK = /^(?:https?:\/\/[^\s"'<>\\]{1,1000}|mailto:[^\s"'<>\\]{3,200}|tel:[+0-9() .-]{3,30}|#(?:[a-zA-Z][\w-]{0,40})?|[a-z0-9][a-z0-9-]{0,60}\.html(?:#[a-zA-Z][\w-]{0,40})?|\/[^\s"'<>\\]{0,500})$/;
const NUM = String.raw`-?\d{1,3}(?:\.\d{1,6})?`;
// Embeds are limited to three exact shapes (no arbitrary iframes): YouTube (no-cookie), Vimeo and an OpenStreetMap map.
const EMBED_OK = new RegExp(String.raw`^(?:https://www\.youtube-nocookie\.com/embed/[A-Za-z0-9_-]{11}|https://player\.vimeo\.com/video/\d{6,12}|https://www\.openstreetmap\.org/export/embed\.html\?bbox=${NUM}%2C${NUM}%2C${NUM}%2C${NUM}&layer=mapnik(?:&marker=${NUM}%2C${NUM})?)$`);
const IMG_OK = /^(?:https:\/\/[^\s"'<>\\]{1,1000}|data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]{1,400000})$/;
const clean = (value: unknown, max: number) => String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, max);

export function sanitizeStyle(raw: unknown): Style {
  const out: Style = {}; if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const rule = PROPS[key]; if (!rule || typeof value !== 'string') continue;
    const ok = rule[1](value.trim()); if (ok !== null && ok !== '') out[key] = value.trim();
  }
  return out;
}
export function sanitizeStyles(raw: unknown): Styles | undefined {
  if (!raw || typeof raw !== 'object') return undefined; const out: Styles = {};
  for (const state of ['base', 'tablet', 'mobile', 'hover'] as const) { const s = sanitizeStyle((raw as any)[state]); if (Object.keys(s).length) out[state] = s; }
  return Object.keys(out).length ? out : undefined;
}

class Counter { nodes = 0; ids = new Set<string>(); }
function sanitizeNode(raw: any, depth: number, counter: Counter): Node | null {
  if (!raw || typeof raw !== 'object' || depth > LIMITS.depth || ++counter.nodes > LIMITS.nodes) return null;
  let t = TAGS.includes(raw.t) ? raw.t : null; if (!t) return null; if (t === 'main' && depth > 0) t = 'div';       // only the page root is <main>
  let id = typeof raw.id === 'string' && ID.test(raw.id) && !counter.ids.has(raw.id) ? raw.id : null;
  if (!id) { do { id = 'n' + Math.random().toString(36).slice(2, 10); } while (counter.ids.has(id)); }
  counter.ids.add(id);
  const node: Node = { id, t };
  if (TEXT_TAGS.has(t) && typeof raw.text === 'string') node.text = clean(raw.text, LIMITS.text);
  const a: Record<string, string> = {}, ra = raw.a && typeof raw.a === 'object' ? raw.a : {};
  if (t === 'a') { if (typeof ra.href === 'string' && URL_OK.test(ra.href.trim())) a.href = ra.href.trim(); if (ra.target === '_blank') a.target = '_blank'; }
  if (t === 'img') { if (typeof ra.src === 'string' && IMG_OK.test(ra.src.trim())) a.src = ra.src.trim(); a.alt = clean(ra.alt, 200); }
  if (t === 'iframe') { if (typeof ra.src === 'string' && EMBED_OK.test(ra.src.trim())) a.src = ra.src.trim(); a.title = clean(ra.title, 120); }
  if (t === 'details' && ra.open === 'open') a.open = 'open';
  if (typeof ra.title === 'string' && ra.title && t !== 'iframe') a.title = clean(ra.title, 120);
  if (typeof ra.anchor === 'string' && /^[a-z][a-z0-9-]{0,40}$/.test(ra.anchor)) a.anchor = ra.anchor;
  if (typeof ra.label === 'string' && ra.label) a.label = clean(ra.label, 120);
  if (Object.keys(a).length) node.a = a;
  const s = sanitizeStyles(raw.s); if (s) node.s = s;
  if (!VOID.has(t) && Array.isArray(raw.c)) {
    const kids = raw.c.map((k: unknown) => sanitizeNode(k, depth + 1, counter)).filter(Boolean) as Node[]; if (kids.length) node.c = kids;
  }
  return node;
}

export function newNode(t: string, extra: Partial<Node> = {}): Node { return { id: 'n' + Math.random().toString(36).slice(2, 10), t, ...extra }; }
export function emptyPage(name = 'Inicio', slug = 'inicio'): Page {
  return { id: 'p' + Math.random().toString(36).slice(2, 8), name, slug, title: name, description: '', root: newNode('main', { s: { base: { display: 'block' } }, c: [] }) };
}
export function emptySite(name = 'Mi sitio'): Site { return { v: 1, name, tokens: JSON.parse(JSON.stringify(DEFAULT_TOKENS)), pages: [emptyPage()] }; }

/** Rebuilds a site from untrusted data: only whitelisted structure survives. Throws a message fit for the user when it cannot be a site at all. */
export function sanitizeSite(raw: unknown): Site {
  const fail = (m: string): never => { throw Object.assign(new Error(m), { status: 400 }); };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('El sitio no es válido.');
  const r = raw as any;
  const tokens: Tokens = JSON.parse(JSON.stringify(DEFAULT_TOKENS));
  if (r.tokens && typeof r.tokens === 'object') {
    for (const key of COLOR_KEYS) { const v = r.tokens.colors?.[key]; if (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)) tokens.colors[key] = v.toLowerCase(); }
    if (typeof r.tokens.font === 'string' && r.tokens.font in FONTS) tokens.font = r.tokens.font;
    if (Number.isFinite(Number(r.tokens.radius))) tokens.radius = Math.min(32, Math.max(0, Math.round(Number(r.tokens.radius))));
    tokens.dark = r.tokens.dark === true;
  }
  if (!Array.isArray(r.pages) || r.pages.length < 1 || r.pages.length > LIMITS.pages) fail(`Un sitio tiene de 1 a ${LIMITS.pages} páginas.`);
  const counter = new Counter(), slugs = new Set<string>(), pageIds = new Set<string>();
  const pages: Page[] = r.pages.map((p: any, i: number) => {
    if (!p || typeof p !== 'object') fail('Página no válida.');
    let slug = typeof p.slug === 'string' && SLUG.test(p.slug) && p.slug.length <= 60 ? p.slug : 'pagina-' + (i + 1);
    while (slugs.has(slug)) slug += '-' + (i + 1); slugs.add(slug);
    let id = typeof p.id === 'string' && /^p[a-z0-9]{3,12}$/.test(p.id) && !pageIds.has(p.id) ? p.id : 'p' + Math.random().toString(36).slice(2, 8); pageIds.add(id);
    const root = sanitizeNode(p.root, 0, counter) ?? emptyPage().root; if (root.t !== 'main') root.t = 'main';
    return { id, name: clean(p.name, LIMITS.name) || 'Página', slug, title: clean(p.title, 120), description: clean(p.description, 300), root };
  });
  const notes: Note[] = [], noteIds = new Set<string>();
  for (const n of Array.isArray(r.notes) ? r.notes.slice(0, LIMITS.notes) : []) {
    if (!n || typeof n !== 'object' || typeof n.text !== 'string' || !n.text.trim()) continue;
    const id = typeof n.id === 'string' && /^c[a-z0-9]{3,10}$/.test(n.id) && !noteIds.has(n.id) ? n.id : 'c' + Math.random().toString(36).slice(2, 8); noteIds.add(id);
    notes.push({ id, node: typeof n.node === 'string' && ID.test(n.node) ? n.node : '', text: clean(n.text, LIMITS.noteText).trim(), done: n.done === true, at: Number.isFinite(Number(n.at)) ? Math.max(0, Math.floor(Number(n.at))) : 0 });
  }
  const site: Site = { v: 1, name: clean(r.name, LIMITS.name).trim() || 'Mi sitio', tokens, pages, ...(notes.length ? { notes } : {}) };
  if (byteLength(site) > LIMITS.bytes) fail('El sitio es demasiado grande (máximo 1,5 MB).');
  return site;
}
export const byteLength = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

/* ---------- rendering ---------- */
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
function declarations(style: Style | undefined): string {
  if (!style) return ''; const out: string[] = [];
  for (const [key, value] of Object.entries(style)) { const rule = PROPS[key]; if (!rule) continue; const ok = rule[1](value); if (ok !== null && ok !== '') out.push(`${rule[0]}:${rule[0] === 'box-shadow' ? ok : value}`); }
  return out.join(';');
}
/** CSS of one page: tokens as custom properties, then each element's rules by breakpoint (tablet/mobile via max-width, hover). Selectors are generated ids only. */
export function renderCss(site: Site, page: Page, { editor = false } = {}): string {
  const t = site.tokens, vars = COLOR_KEYS.map(k => `--b-${k}:${t.colors[k]}`).join(';') + `;--b-radius:${t.radius}px`;
  const dark = t.dark ? `;--b-bg:#0b0f19;--b-surface:#161b2b;--b-text:#f3f4f6;--b-muted:#9ca3af` : '';
  const base: string[] = [], tablet: string[] = [], mobile: string[] = [], hover: string[] = [];
  const walk = (n: Node) => {
    const sel = `[data-bid="${n.id}"]`;
    const b = declarations(n.s?.base), ta = declarations(n.s?.tablet), mo = declarations(n.s?.mobile), ho = declarations(n.s?.hover);
    if (b) base.push(`${sel}{${b}}`); if (ta) tablet.push(`${sel}{${ta}}`); if (mo) mobile.push(`${sel}{${mo}}`); if (ho) hover.push(`${sel}:hover{${ho}}`);
    n.c?.forEach(walk);
  };
  walk(page.root);
  const parts = [
    '@layer reset, tokens, builder;',
    `@layer reset{*,*::before,*::after{box-sizing:border-box}html{-webkit-text-size-adjust:100%}body{margin:0}img{max-width:100%;display:block}h1,h2,h3,h4,h5,h6,p,ul,ol,figure,blockquote{margin:0}a{color:inherit}button{font:inherit}}`,
    `@layer tokens{:root{${vars}${dark}}body{background:var(--b-bg);color:var(--b-text);font-family:${FONTS[t.font] ?? FONTS.system};line-height:1.55}}`,
    `@layer builder{${base.join('')}${hover.join('')}@media (max-width:${BREAKPOINTS.tablet}px){${tablet.join('')}}@media (max-width:${BREAKPOINTS.mobile}px){${mobile.join('')}}}`,
  ];
  if (editor) parts.push('[data-bid]{cursor:default}[data-bid].b-hover{outline:1px dashed #60a5fa;outline-offset:-1px}[data-bid].b-selected{outline:2px solid #2563eb!important;outline-offset:-2px}[data-bid].b-drop-in{outline:2px solid #10b981!important;outline-offset:-2px}[data-bid].b-drop-before{box-shadow:0 -3px 0 #10b981!important}[data-bid].b-drop-after{box-shadow:0 3px 0 #10b981!important}[data-bid].b-embed{display:grid;place-items:center;min-height:160px;background:#e5e7eb;color:#4b5563;font:13px system-ui;text-align:center;padding:12px}main:empty::before{content:"Arrastra una sección o un elemento aquí";display:block;padding:80px 24px;text-align:center;color:#9ca3af;font:14px system-ui}');
  return parts.join('\n');
}
/** HTML of one page body. `placeholder` (editor canvas and sandboxed preview) swaps embeds for a plain box and opens every <details>, so everything stays selectable without loading third-party content. */
export function renderBody(node: Node, opts: { placeholder?: boolean } = {}): string {
  const attrs: string[] = [`data-bid="${node.id}"`];
  const a = node.a ?? {}, kids = () => (node.c ?? []).map(k => renderBody(k, opts)).join('');
  if (a.anchor) attrs.push(`id="${esc(a.anchor)}"`);
  if (a.label) attrs.push(`aria-label="${esc(a.label)}"`);
  if (a.title && node.t !== 'iframe') attrs.push(`title="${esc(a.title)}"`);
  if (node.t === 'iframe') {
    if (opts.placeholder || !a.src) return `<div ${attrs.join(' ')} class="b-embed">${esc(a.title || 'Contenido incrustado')}${a.src ? ' (se muestra en la página exportada)' : ': añade el enlace en el panel'}</div>`;
    return `<iframe ${attrs.join(' ')} src="${esc(a.src)}" title="${esc(a.title || 'Contenido incrustado')}" loading="lazy" referrerpolicy="no-referrer" allowfullscreen sandbox="allow-scripts allow-same-origin allow-presentation"></iframe>`;
  }
  if (node.t === 'details' && (a.open === 'open' || opts.placeholder)) attrs.push('open');
  if (node.t === 'a') { if (a.href) attrs.push(`href="${esc(a.href)}"`); if (a.target === '_blank') attrs.push('target="_blank"', 'rel="noopener noreferrer"'); }
  if (node.t === 'button') attrs.push('type="button"');
  if (node.t === 'img') { if (a.src) attrs.push(`src="${esc(a.src)}"`); attrs.push(`alt="${esc(a.alt ?? '')}"`, 'loading="lazy"', 'referrerpolicy="no-referrer"'); }
  const open = `<${node.t} ${attrs.join(' ')}>`;
  if (VOID.has(node.t)) return open;
  return `${open}${node.text ? esc(node.text).replace(/\n/g, '<br>') : ''}${kids()}</${node.t}>`;
}
/** A complete standalone document (no scripts) for the page, ready to save as .html. */
export function renderDocument(site: Site, page: Page, { lang = 'es', placeholder = false } = {}): string {
  return `<!doctype html>\n<html lang="${esc(lang)}">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${esc(page.title || page.name)}</title>\n${page.description ? `<meta name="description" content="${esc(page.description)}">\n` : ''}<style>\n${renderCss(site, page)}\n</style>\n</head>\n<body>\n${renderBody(page.root, { placeholder })}\n</body>\n</html>\n`;
}
