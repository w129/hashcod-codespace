// Cursor y selección dentro de un bloque editable, por posición en el texto (cada <br> cuenta como un «\n», igual que en
// rich.ts). Así el formato vive en los datos (Span[]) y el DOM solo se lee y se pinta; nunca se usa innerHTML.

/** Texto del elemento con cada <br> como «\n»: casa con las posiciones de selectionOffsets. */
export function fullText(el: Node): string {
  let s = '';
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) s += (n as Text).data;
    else if ((n as Element).tagName === 'BR') s += '\n';
  }
  return s;
}

/** Posición de un punto (nodo, desplazamiento) contada desde el principio del elemento. */
function offsetOf(el: HTMLElement, node: Node, offset: number): number {
  const r = document.createRange();
  r.selectNodeContents(el);
  r.setEnd(node, offset);
  return fullText(r.cloneContents()).length;
}

/** Selección dentro del elemento como [inicio, fin]; null si no está dentro. */
export function selectionOffsets(el: HTMLElement): [number, number] | null {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  if (!el.contains(r.startContainer) || !el.contains(r.endContainer)) return null;
  const a = offsetOf(el, r.startContainer, r.startOffset);
  const b = r.collapsed ? a : offsetOf(el, r.endContainer, r.endOffset);
  return [Math.min(a, b), Math.max(a, b)];
}

/** Posición del cursor; −1 si no está dentro. */
export function caretOffset(el: HTMLElement): number {
  return selectionOffsets(el)?.[0] ?? -1;
}

/** Punto del DOM para una posición de texto. */
function pointAt(el: HTMLElement, offset: number): [Node, number] {
  let left = Math.max(0, offset);
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) {
      const len = (n as Text).data.length;
      if (left <= len) return [n, left];
      left -= len;
    } else if ((n as Element).tagName === 'BR') {
      const parent = n.parentNode as Node;
      const idx = Array.prototype.indexOf.call(parent.childNodes, n) as number;
      if (left === 0) return [parent, idx];
      left -= 1;
      if (left === 0) return [parent, idx + 1];
    }
  }
  return [el, el.childNodes.length];
}

/** Selecciona [inicio, fin] (o coloca el cursor si es un solo punto) y enfoca el elemento. */
export function setSelection(el: HTMLElement, start: number | 'start' | 'end', end?: number): void {
  el.focus({ preventScroll: true });
  const sel = window.getSelection();
  if (!sel) return;
  const total = fullText(el).length;
  const a = start === 'start' ? 0 : start === 'end' ? total : Math.min(start, total);
  const b = end === undefined ? a : Math.min(end, total);
  const range = document.createRange();
  const [sn, so] = pointAt(el, a);
  range.setStart(sn, so);
  const [en, eo] = pointAt(el, b);
  range.setEnd(en, eo);
  sel.removeAllRanges();
  sel.addRange(range);
}

/** ¿El cursor está en la primera / última línea visual del elemento? (para pasar de bloque con las flechas). */
export function caretOnEdgeLine(el: HTMLElement, edge: 'top' | 'bottom'): boolean {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return true;
  const r = sel.getRangeAt(0).cloneRange();
  r.collapse(true);
  const rect = r.getClientRects()[0];
  if (!rect) {
    const off = caretOffset(el);
    return edge === 'top' ? off <= 0 : off >= fullText(el).length;
  }
  const box = el.getBoundingClientRect();
  const line = parseFloat(getComputedStyle(el).lineHeight) || 24;
  return edge === 'top' ? rect.top - box.top < line * 0.8 : box.bottom - rect.bottom < line * 0.8;
}

/** Rectángulo de la selección actual (para colocar menús flotantes). */
export function selectionRect(): DOMRect | null {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  const rects = r.getClientRects();
  if (rects.length) return rects[0];
  const rect = r.getBoundingClientRect();
  return rect.width || rect.height ? rect : null;
}
