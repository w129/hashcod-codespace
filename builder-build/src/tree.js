// Pure, immutable operations on a page tree (nodes of builder-model.ts).
import { newNode } from '../../supabase/functions/hashcod-shared-cloud/builder-model.ts';

export const VOID = new Set(['img', 'hr', 'iframe']);
export const TEXT_ONLY = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'span', 'button', 'strong', 'em', 'figcaption', 'summary']);   // hold text, not children
export const canContain = node => !VOID.has(node.t) && !TEXT_ONLY.has(node.t) && node.t !== 'a' ? true : node.t === 'a';          // links may wrap elements (a card, an image)

export function find(root, id) { if (root.id === id) return root; for (const c of root.c ?? []) { const f = find(c, id); if (f) return f; } return null; }
export function pathTo(root, id, trail = []) { const here = [...trail, root]; if (root.id === id) return here; for (const c of root.c ?? []) { const p = pathTo(c, id, here); if (p) return p; } return null; }
export function parentOf(root, id) { const path = pathTo(root, id); return path && path.length > 1 ? path[path.length - 2] : null; }
export function update(root, id, fn) {
  if (root.id === id) return fn(root);
  if (!root.c) return root;
  let changed = false; const c = root.c.map(k => { const n = update(k, id, fn); if (n !== k) changed = true; return n; });
  return changed ? { ...root, c } : root;
}
export function remove(root, id) {
  if (!root.c) return root; const c = root.c.filter(k => k.id !== id).map(k => remove(k, id));
  const same = c.length === root.c.length && c.every((k, i) => k === root.c[i]); if (same) return root;
  const next = { ...root, c }; if (!c.length) delete next.c; return next;
}
export function insert(root, parentId, index, node) {
  return update(root, parentId, p => { const c = [...(p.c ?? [])]; c.splice(Math.max(0, Math.min(index, c.length)), 0, node); return { ...p, c }; });
}
export function contains(node, id) { return !!find(node, id); }
export function move(root, id, parentId, index) {
  const node = find(root, id); if (!node || id === root.id || contains(node, parentId)) return root;
  const parent = parentOf(root, id); let at = index;
  if (parent && parent.id === parentId) { const old = parent.c.findIndex(k => k.id === id); if (old < index) at -= 1; }
  return insert(remove(root, id), parentId, at, node);
}
export function reid(node) { return { ...node, id: newNode('div').id, ...(node.c ? { c: node.c.map(reid) } : {}) }; }
export function duplicate(root, id) {
  const parent = parentOf(root, id); if (!parent) return { root, id: null };
  const copy = reid(find(root, id)), index = parent.c.findIndex(k => k.id === id) + 1;
  return { root: insert(root, parent.id, index, copy), id: copy.id };
}
export function shift(root, id, delta) {
  const parent = parentOf(root, id); if (!parent) return root;
  const i = parent.c.findIndex(k => k.id === id), j = i + delta; if (j < 0 || j >= parent.c.length) return root;
  return update(root, parent.id, p => { const c = [...p.c]; [c[i], c[j]] = [c[j], c[i]]; return { ...p, c }; });
}
/** Where a new element goes when the user clicks it in the palette: inside the selected container, after the selected element, or at the end of the page. */
export function insertionPoint(root, selId) {
  const sel = selId && find(root, selId);
  if (sel && canContain(sel) && sel.t !== 'a') return { parentId: sel.id, index: (sel.c ?? []).length };
  if (sel) { const parent = parentOf(root, sel.id); if (parent) return { parentId: parent.id, index: parent.c.findIndex(k => k.id === sel.id) + 1 }; }
  return { parentId: root.id, index: (root.c ?? []).length };
}
/** Where a ready-made section goes: at page level, right after the top-level block that holds the selection (or at the end). */
export function sectionPoint(root, selId) {
  const path = selId ? pathTo(root, selId) : null;
  if (path && path.length > 1) { const top = path[1]; return { parentId: root.id, index: root.c.findIndex(k => k.id === top.id) + 1 }; }
  return { parentId: root.id, index: (root.c ?? []).length };
}
export function label(node) {
  const text = node.text ? node.text.replace(/\s+/g, ' ').trim().slice(0, 26) : '';
  return `${NAMES[node.t] ?? node.t}${text ? ` · ${text}` : ''}`;
}
export const NAMES = { details: 'Desplegable', summary: 'Título del desplegable', iframe: 'Vídeo o mapa', main: 'Página', section: 'Sección', div: 'Contenedor', header: 'Cabecera', footer: 'Pie', nav: 'Navegación', article: 'Artículo', aside: 'Lateral', h1: 'Título 1', h2: 'Título 2', h3: 'Título 3', h4: 'Título 4', h5: 'Título 5', h6: 'Título 6',
  p: 'Párrafo', span: 'Texto', a: 'Enlace', button: 'Botón', img: 'Imagen', ul: 'Lista', ol: 'Lista numerada', li: 'Elemento', hr: 'Separador', blockquote: 'Cita', figure: 'Figura', figcaption: 'Pie de figura', strong: 'Negrita', em: 'Cursiva' };
