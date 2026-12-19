// Editor de bloques de Notas (como Notion): cada bloque es un elemento editable cuyo texto vive en los datos (Span[]).
// El teclado, el formato, pegar, partir y unir bloques operan sobre los datos con las funciones puras de rich.ts/blocks.ts;
// el DOM solo se lee (fromDom) y se pinta (renderInto). Nunca se guarda ni se pinta HTML.
import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  block as newBlock, childrenRange, duplicate, FOLD_TYPES, indent as indentBlock, indexOf, insertAfter, LIST_TYPES, marker, move, numbering,
  parseVideo, remove, shortcutFor, splitType, TEXT_TYPES, tocEntries, turnInto, update, visible, blocksFromPlainText,
} from './blocks';
import { BookmarkBlock, CodeBlock, Editable, EquationBlock, ImageBlock, PageLinkBlock, VideoBlock, type EditableEvents } from './BlockView';
import { filterCommands, PLACEHOLDER, type Command } from './commands';
import { caretOnEdgeLine, selectionOffsets, selectionRect, setSelection } from './dom';
import { ChevronIcon, GripIcon, PlusIcon } from './icons';
import { AudioBlock, BreadcrumbBlock, FileBlock, LinkToPageBlock, TableBlock, TocBlock } from './NotionBlocks';
import { compressImage, ImageError } from './media';
import { BlockMenu, InlineToolbar, SlashMenu, type BlockAction, type ToolbarState } from './Menus';
import { anchorOf, Popover, type Anchor } from './Popover';
import { Glyph } from './glyph';
import { IconPicker } from './IconPicker';
import { concat, formatOf, insertText, length, plain, removeRange, safeUrl, setColor, setLink, slice, split, toggleMark, type Mark, type Span } from './rich';
import type { Block, BlockType, Summary } from './types';

export interface EditorProps {
  blocks: Block[];
  onChange: (next: Block[]) => void;
  readOnly?: boolean;
  /** Id de la página que se edita (para la ruta de navegación y para no enlazarse a sí misma). */
  pageId: string;
  pages: readonly Summary[];
  onOpenPage: (id: string) => void;
  onCreateSubpage: () => Promise<string | null>;
  videoTool: boolean;
  container: HTMLElement | null;
  onNotice: (text: string) => void;
}

type Focus = { id: string; start: number | 'start' | 'end'; end?: number };
interface Slash { id: string; start: number; query: string; index: number; anchor: Anchor }

const NO_TOC: ReturnType<typeof tocEntries> = [];
const isText = (b: Block | undefined): boolean => !!b && TEXT_TYPES.has(b.type);
const mod = (e: React.KeyboardEvent) => e.metaKey || e.ctrlKey;

export function Editor({ blocks, onChange, readOnly = false, pageId, pages, onOpenPage, onCreateSubpage, videoTool, container, onNotice }: EditorProps) {
  const root = useRef<HTMLDivElement>(null);
  const blocksRef = useRef(blocks);
  blocksRef.current = blocks;
  const focusReq = useRef<Focus | null>(null);
  const [, force] = useReducer((x: number) => x + 1, 0); // volver a pintar solo para mover el foco, sin guardar
  const [slash, setSlash] = useState<Slash | null>(null);
  const slashRef = useRef(slash);
  slashRef.current = slash;
  const [menu, setMenu] = useState<{ id: string; anchor: Anchor } | null>(null);
  const [emoji, setEmoji] = useState<{ id: string; anchor: Anchor } | null>(null);
  const [toolbar, setToolbar] = useState<ToolbarState | null>(null);
  const toolbarRef = useRef(toolbar);
  toolbarRef.current = toolbar;
  const [drag, setDrag] = useState<{ id: string; over: string; pos: 'before' | 'after' } | null>(null);

  const commit = useCallback((next: Block[], focus?: Focus) => {
    if (focus) focusReq.current = focus;
    blocksRef.current = next;
    onChange(next);
  }, [onChange]);

  const elOf = (id: string): HTMLElement | null =>
    root.current?.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(id)}"]`) ?? null;

  // Aplica el enfoque pedido cuando el bloque ya está pintado.
  useLayoutEffect(() => {
    const f = focusReq.current;
    if (!f) return;
    const el = elOf(f.id);
    if (!el) return;
    focusReq.current = null;
    if (el instanceof HTMLTextAreaElement) {
      el.focus();
      const pos = f.start === 'end' ? el.value.length : f.start === 'start' ? 0 : f.start;
      el.setSelectionRange(pos, f.end ?? pos);
    } else {
      setSelection(el, f.start, f.end);
    }
  });

  const shown = useMemo(() => (readOnly ? blocks : visible(blocks)), [blocks, readOnly]);
  const numbers = useMemo(() => numbering(blocks), [blocks]);

  /** Bloque editable vecino entre los visibles (para flechas y para unir). */
  const neighbour = (id: string, dir: -1 | 1, editableOnly = true): Block | undefined => {
    const list = visible(blocksRef.current);
    for (let i = indexOf(list, id) + dir; i >= 0 && i < list.length; i += dir) {
      const b = list[i];
      if (!editableOnly || isText(b) || b.type === 'code') return b;
    }
    return undefined;
  };

  const patch = useCallback((id: string, p: Partial<Block>, focus?: Focus) => commit(update(blocksRef.current, id, p), focus), [commit]);

  // ------------------------------------------------------------ escribir

  const closeSlash = () => setSlash(null);

  const onRich = useCallback((id: string, rich: Span[], el: HTMLElement) => {
    commit(update(blocksRef.current, id, { rich }));
    const s = slashRef.current;
    if (s && s.id === id) {
      const caret = selectionOffsets(el)?.[0] ?? -1;
      const text = plain(rich);
      const query = text.slice(s.start + 1, Math.max(s.start + 1, caret));
      if (caret <= s.start || text[s.start] !== '/' || query.length > 24 || query.includes('\n') || (/\s$/.test(query) && filterCommands(query).length === 0)) setSlash(null);
      else setSlash({ ...s, query, index: 0 });
    }
  }, [commit]);

  const enter = useCallback((b: Block, el: HTMLElement, lineBreak: boolean) => {
    const sel = selectionOffsets(el) ?? [length(b.rich), length(b.rich)];
    const rich = removeRange(b.rich ?? [], sel[0], sel[1]);
    const at = sel[0];
    if (lineBreak) {
      commit(update(blocksRef.current, b.id, { rich: insertText(rich, at, '\n') }), { id: b.id, start: at + 1 });
      return;
    }
    // Lista vacía: Intro la saca de la lista (primero quita sangría, luego la vuelve texto), como en Notion.
    if (LIST_TYPES.has(b.type) && length(rich) === 0) {
      if ((b.indent ?? 0) > 0) commit(indentBlock(blocksRef.current, b.id, -1), { id: b.id, start: 0 });
      else commit(turnInto(blocksRef.current, b.id, 'text'), { id: b.id, start: 0 });
      return;
    }
    const type: BlockType = splitType(b);
    const childIndent = FOLD_TYPES.has(b.type) && b.open ? (b.indent ?? 0) + 1 : b.indent ?? 0;
    if (at === 0 && length(rich) > 0) {
      // Cursor al principio: se abre una línea vacía encima y el cursor se queda en el bloque.
      const nb = newBlock(type, { indent: b.indent ?? 0 });
      const i = indexOf(blocksRef.current, b.id);
      const next = blocksRef.current.slice();
      next.splice(i, 0, nb);
      commit(update(next, b.id, { rich }), { id: b.id, start: 0 });
      return;
    }
    const [left, right] = split(rich, at);
    const nb = newBlock(type, { indent: childIndent, rich: right, ...(type === 'todo' ? { checked: false } : {}) });
    commit(insertAfter(update(blocksRef.current, b.id, { rich: left }), b.id, nb), { id: nb.id, start: 'start' });
  }, [commit]);

  const formatRange = useCallback((id: string, start: number, end: number, fn: (r: Span[]) => Span[]) => {
    const b = blocksRef.current.find(x => x.id === id);
    if (!b || !isText(b)) return;
    commit(update(blocksRef.current, id, { rich: fn(b.rich ?? []) }), { id, start, end });
  }, [commit]);

  const onKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>, b: Block, el: HTMLDivElement) => {
    if (e.nativeEvent.isComposing) return;
    const s = slashRef.current;
    if (s && s.id === b.id) {
      const items = filterCommands(s.query);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = Math.max(1, items.length);
        setSlash({ ...s, index: (s.index + (e.key === 'ArrowDown' ? 1 : n - 1)) % n });
        return;
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && items[s.index]) { e.preventDefault(); void pick(items[s.index]); return; }
      if (e.key === 'Escape') { e.preventDefault(); setSlash(null); return; }
    }
    const sel = selectionOffsets(el) ?? [0, 0];
    const [start, end] = sel;
    const len = length(b.rich);
    const k = e.key.toLowerCase();

    if (mod(e) && !e.altKey) {
      const mark: Mark | null = k === 'b' ? 'b' : k === 'i' ? 'i' : k === 'u' ? 'u' : k === 'e' ? 'code' : (k === 's' || k === 'x') && e.shiftKey ? 's' : null;
      if (mark) {
        e.preventDefault();
        if (start !== end) formatRange(b.id, start, end, r => toggleMark(r, start, end, mark));
        return;
      }
      if (k === 'k') {
        e.preventDefault();
        if (start !== end) openToolbar(el, b, true);
        return;
      }
    }
    switch (e.key) {
      case 'Enter':
        e.preventDefault();
        enter(b, el, e.shiftKey);
        return;
      case 'Tab':
        e.preventDefault();
        commit(indentBlock(blocksRef.current, b.id, e.shiftKey ? -1 : 1), { id: b.id, start, end });
        return;
      case 'Backspace': {
        if (start !== 0 || end !== 0) return;
        e.preventDefault();
        if (b.type !== 'text') { commit(turnInto(blocksRef.current, b.id, 'text'), { id: b.id, start: 0 }); return; }
        if ((b.indent ?? 0) > 0) { commit(indentBlock(blocksRef.current, b.id, -1), { id: b.id, start: 0 }); return; }
        const prev = neighbour(b.id, -1, false);
        if (!prev) return;
        if (isText(prev)) {
          const at = length(prev.rich);
          commit(remove(update(blocksRef.current, prev.id, { rich: concat(prev.rich ?? [], b.rich ?? []) }), b.id), { id: prev.id, start: at });
        } else if (prev.type === 'divider') {
          commit(remove(blocksRef.current, prev.id), { id: b.id, start: 0 });
        } else if (len === 0) {
          const before = neighbour(b.id, -1);
          commit(remove(blocksRef.current, b.id), before ? { id: before.id, start: 'end' } : undefined);
        }
        return;
      }
      case 'Delete': {
        if (start !== len || end !== len) return;
        const next = neighbour(b.id, 1, false);
        if (!next || !isText(next)) return;
        e.preventDefault();
        commit(remove(update(blocksRef.current, b.id, { rich: concat(b.rich ?? [], next.rich ?? []) }), next.id), { id: b.id, start: len });
        return;
      }
      case 'ArrowUp':
      case 'ArrowLeft': {
        if (e.shiftKey || start !== end) return;
        if (e.key === 'ArrowUp' ? !caretOnEdgeLine(el, 'top') : start !== 0) return;
        const prev = neighbour(b.id, -1);
        if (!prev) return;
        e.preventDefault();
        focusReq.current = { id: prev.id, start: 'end' };
        setSlash(null);
        force();
        return;
      }
      case 'ArrowDown':
      case 'ArrowRight': {
        if (e.shiftKey || start !== end) return;
        if (e.key === 'ArrowDown' ? !caretOnEdgeLine(el, 'bottom') : start !== len) return;
        const next = neighbour(b.id, 1);
        if (!next) return;
        e.preventDefault();
        focusReq.current = { id: next.id, start: 'start' };
        force();
        return;
      }
      case ' ': {
        // Atajos de Markdown al principio de un bloque de texto: «# », «- », «1. », «[] », «> », «```»…
        if (b.type !== 'text' || start !== end) return;
        const prefix = plain(b.rich).slice(0, start);
        if (prefix === '```') {
          e.preventDefault();
          const rest = plain(removeRange(b.rich ?? [], 0, start));
          commit(update(turnInto(blocksRef.current, b.id, 'code'), b.id, { text: rest }), { id: b.id, start: 0 });
          return;
        }
        const sc = shortcutFor(prefix);
        if (!sc) return;
        e.preventDefault();
        const rest = removeRange(b.rich ?? [], 0, start);
        const turned = update(turnInto(blocksRef.current, b.id, sc.type), b.id, { rich: rest, ...(sc.checked !== undefined ? { checked: sc.checked } : {}) });
        commit(turned, { id: b.id, start: 0 });
        return;
      }
      case '-': {
        if (b.type !== 'text' || start !== 2 || plain(b.rich) !== '--') return;
        e.preventDefault();
        const nb = newBlock('text');
        const withDivider = update(turnInto(blocksRef.current, b.id, 'divider'), b.id, {});
        commit(insertAfter(withDivider, b.id, nb), { id: nb.id, start: 0 });
        return;
      }
      case '/': {
        const rect = selectionRect() ?? el.getBoundingClientRect();
        setSlash({ id: b.id, start, query: '', index: 0, anchor: { top: rect.top, left: rect.left, bottom: rect.bottom, right: rect.right, width: 0, height: rect.height } });
        return;
      }
      case 'Escape':
        el.blur();
        return;
    }
  }, [commit, enter, formatRange]);

  // ------------------------------------------------------------ pegar y soltar archivos

  const addImages = useCallback(async (b: Block, files: File[]) => {
    const images = files.filter(f => /^image\/(png|jpeg|webp|gif)$/.test(f.type)).slice(0, 10);
    if (!images.length) { onNotice('Solo se pueden soltar imágenes PNG, JPG, WebP o GIF.'); return; }
    let after = b.id;
    let next = blocksRef.current;
    const ids: string[] = [];
    for (let i = 0; i < images.length; i++) {
      if (i === 0 && isText(b) && length(b.rich) === 0) {
        next = turnInto(next, b.id, 'image');
        ids.push(b.id);
      } else {
        const nb = newBlock('image');
        next = insertAfter(next, after, nb);
        after = nb.id;
        ids.push(nb.id);
      }
    }
    commit(next);
    for (let i = 0; i < images.length; i++) {
      try {
        const url = await compressImage(images[i]);
        commit(update(blocksRef.current, ids[i], { url }));
      } catch (e) {
        onNotice(e instanceof ImageError ? e.message : 'No se pudo preparar una imagen.');
      }
    }
  }, [commit, onNotice]);

  const onPaste = useCallback((e: React.ClipboardEvent<HTMLDivElement>, b: Block, el: HTMLDivElement) => {
    e.preventDefault(); // nunca se pega HTML: solo texto o imágenes
    const files = Array.from(e.clipboardData.files);
    if (files.length) { void addImages(b, files); return; }
    const text = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
    if (!text) return;
    const [start, end] = selectionOffsets(el) ?? [length(b.rich), length(b.rich)];
    const trimmed = text.trim();
    if (safeUrl(trimmed) && !trimmed.includes('\n')) {
      if (start !== end) { formatRange(b.id, start, end, r => setLink(r, start, end, trimmed)); return; }
      const video = parseVideo(trimmed);
      if (video && length(b.rich) === 0 && b.type === 'text') {
        commit(update(turnInto(blocksRef.current, b.id, 'video'), b.id, { url: video.url, title: video.provider === 'youtube' ? 'Vídeo de YouTube' : 'Vídeo de Vimeo' }));
        return;
      }
      const rich = concat(slice(b.rich ?? [], 0, start), [{ t: trimmed, href: trimmed }], slice(b.rich ?? [], end));
      commit(update(blocksRef.current, b.id, { rich }), { id: b.id, start: start + trimmed.length });
      return;
    }
    if (text.includes('\n') && text.trim().includes('\n')) {
      const pasted = blocksFromPlainText(text);
      if (!pasted.length) return;
      const [left, right] = split(removeRange(b.rich ?? [], start, end), start);
      let next = update(blocksRef.current, b.id, { rich: left });
      let after = b.id;
      for (const nb of pasted) { next = insertAfter(next, after, { ...nb, indent: Math.min(8, (nb.indent ?? 0) + (b.indent ?? 0)) }); after = nb.id; }
      if (length(right)) { const tail = newBlock(splitType(b), { rich: right, indent: b.indent ?? 0 }); next = insertAfter(next, after, tail); }
      if (length(left) === 0) next = remove(next, b.id);
      const last = pasted[pasted.length - 1];
      commit(next, isText(last) || last.type === 'code' ? { id: last.id, start: 'end' } : undefined);
      return;
    }
    const rich = insertText(removeRange(b.rich ?? [], start, end), start, text);
    commit(update(blocksRef.current, b.id, { rich }), { id: b.id, start: start + text.length });
  }, [addImages, commit, formatRange]);

  const events = useMemo<EditableEvents>(() => ({
    onRich, onKeyDown, onEnter: enter, onPaste, onDropFiles: (b, files) => void addImages(b, Array.from(files)),
  }), [onRich, onKeyDown, enter, onPaste, addImages]);

  // ------------------------------------------------------------ menú «/»

  const pick = async (c: Command) => {
    const s = slashRef.current;
    setSlash(null);
    if (!s) return;
    const el = elOf(s.id);
    const b = blocksRef.current.find(x => x.id === s.id);
    if (!b || !el) return;
    const caret = selectionOffsets(el)?.[0] ?? s.start + 1 + s.query.length;
    const rich = removeRange(b.rich ?? [], s.start, Math.max(caret, s.start + 1));
    let next = update(blocksRef.current, b.id, { rich });
    let target = b.id;
    if (length(rich) === 0) {
      next = turnInto(next, b.id, c.type);
    } else {
      const nb = newBlock(c.type, { indent: b.indent ?? 0 });
      next = insertAfter(next, b.id, nb);
      target = nb.id;
    }
    if (c.type === 'callout') next = update(next, target, { icon: '💡' });
    if (c.type === 'toggle') next = update(next, target, { open: true });
    if (c.type === 'divider' || c.type === 'table' || c.type === 'toc' || c.type === 'breadcrumb') {
      // Bloques sin texto propio: se deja un párrafo debajo para seguir escribiendo, como en Notion.
      const after = newBlock('text', { indent: blocksRef.current.find(x => x.id === target)?.indent ?? 0 });
      next = insertAfter(next, target, after);
      commit(next, { id: after.id, start: 0 });
      return;
    }
    if (c.type === 'page') {
      commit(update(next, target, { page: '' }));
      const id = await onCreateSubpage();
      if (id) commit(update(blocksRef.current, target, { page: id }));
      else commit(remove(blocksRef.current, target));
      return;
    }
    const focusable = TEXT_TYPES.has(c.type) || c.type === 'code';
    commit(next, focusable ? { id: target, start: 0 } : undefined);
  };

  // ------------------------------------------------------------ barra de formato sobre la selección

  const openToolbar = (el: HTMLElement, b: Block, linkOpen = false) => {
    const sel = selectionOffsets(el);
    const rect = selectionRect();
    if (!sel || sel[0] === sel[1] || !rect) return;
    const f = formatOf(b.rich ?? [], sel[0], sel[1]);
    setToolbar({ id: b.id, start: sel[0], end: sel[1], anchor: { top: rect.top, left: rect.left, bottom: rect.bottom, right: rect.right, width: rect.width, height: rect.height }, ...f, linkOpen });
  };

  useEffect(() => {
    if (readOnly) return;
    const onSel = () => {
      if (toolbarRef.current?.linkOpen) return;
      const sel = window.getSelection();
      const node = sel?.anchorNode;
      const el = (node && (node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement))?.closest<HTMLElement>('.hnt-editable');
      if (!el || !root.current?.contains(el) || !sel || sel.isCollapsed) { if (toolbarRef.current) setToolbar(null); return; }
      const b = blocksRef.current.find(x => x.id === el.dataset.blockId);
      if (b) openToolbar(el, b);
    };
    document.addEventListener('selectionchange', onSel);
    return () => document.removeEventListener('selectionchange', onSel);
  }, [readOnly]);

  const applyToolbar = (fn: (r: Span[], s: number, e: number) => Span[], keepOpen = true) => {
    const t = toolbarRef.current;
    if (!t) return;
    formatRange(t.id, t.start, t.end, r => fn(r, t.start, t.end));
    if (!keepOpen) setToolbar(null);
    else {
      const b = blocksRef.current.find(x => x.id === t.id);
      if (b) setToolbar({ ...t, ...formatOf(b.rich ?? [], t.start, t.end), linkOpen: false });
    }
  };

  // ------------------------------------------------------------ acciones del bloque

  const act = (id: string, a: BlockAction) => {
    setMenu(null);
    const list = blocksRef.current;
    const i = indexOf(list, id);
    if (i < 0) return;
    switch (a.kind) {
      case 'turn': commit(turnInto(list, id, a.type), TEXT_TYPES.has(a.type) || a.type === 'code' ? { id, start: 'end' } : undefined); break;
      case 'color': commit(update(list, id, { color: a.color === 'default' ? '' : a.color })); break;
      case 'duplicate': commit(duplicate(list, id)); break;
      case 'delete': {
        const prev = neighbour(id, -1);
        const [, e] = childrenRange(list, i);
        const next = list.slice(0, i).concat(list.slice(e));
        commit(next.length ? next : [newBlock()], prev ? { id: prev.id, start: 'end' } : undefined);
        break;
      }
      case 'up': {
        const vis = visible(list);
        const k = indexOf(vis, id);
        if (k > 0) commit(move(list, id, vis[k - 1].id));
        break;
      }
      case 'down': {
        const vis = visible(list);
        const [, e] = childrenRange(list, i);
        const after = list[e];
        if (after) { const [, e2] = childrenRange(list, e); commit(move(list, id, list[e2]?.id ?? null)); }
        else if (vis[indexOf(vis, id) + 1]) commit(move(list, id, null));
        break;
      }
      case 'copy': {
        const b = list[i];
        void navigator.clipboard?.writeText(b.text ?? plain(b.rich)).then(() => onNotice('Código copiado.'), () => onNotice('El navegador no dejó copiar.'));
        break;
      }
    }
  };

  const drop = (targetId: string, pos: 'before' | 'after') => {
    const d = drag;
    setDrag(null);
    if (!d || d.id === targetId) return;
    const list = blocksRef.current;
    if (pos === 'before') { commit(move(list, d.id, targetId)); return; }
    const i = indexOf(list, targetId);
    const [, e] = childrenRange(list, i);
    commit(move(list, d.id, list[e]?.id ?? null));
  };

  const addAtEnd = () => {
    const list = blocksRef.current;
    const last = list[list.length - 1];
    if (last && isText(last) && length(last.rich) === 0 && !(last.indent ?? 0)) { focusReq.current = { id: last.id, start: 0 }; commit(list.slice()); return; }
    const nb = newBlock('text');
    commit([...list, nb], { id: nb.id, start: 0 });
  };

  const addBelow = (id: string) => {
    const list = blocksRef.current;
    const b = list.find(x => x.id === id);
    const nb = newBlock('text', { indent: b?.indent ?? 0 });
    const i = indexOf(list, id);
    const [, e] = childrenRange(list, i);
    const next = list.slice();
    next.splice(e, 0, nb);
    commit(next, { id: nb.id, start: 0 });
    requestAnimationFrame(() => {
      const el = elOf(nb.id);
      if (!el) return;
      const r = el.getBoundingClientRect();
      setSlash({ id: nb.id, start: 0, query: '', index: 0, anchor: { top: r.top, left: r.left, bottom: r.bottom, right: r.left, width: 0, height: r.height } });
      // El menú «/» espera la barra escrita: se agrega a los datos como si se hubiera tecleado.
      commit(update(blocksRef.current, nb.id, { rich: [{ t: '/' }] }), { id: nb.id, start: 1 });
    });
  };

  // Sin bloque de tabla de contenido se pasa siempre la misma lista vacía, para que las filas (memo) no se vuelvan a pintar.
  const toc = useMemo(() => (blocks.some(b => b.type === 'toc') ? tocEntries(blocks) : NO_TOC), [blocks]);
  const jump = useCallback((id: string) => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    root.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    focusReq.current = { id, start: 'end' };
    force();
  }, []);

  const slashItems = slash ? filterCommands(slash.query) : [];
  const menuBlock = menu ? blocks.find(b => b.id === menu.id) : undefined;
  const emojiBlock = emoji ? blocks.find(b => b.id === emoji.id) : undefined;

  return (
    <div ref={root} className={`hnt-editor ${readOnly ? 'is-readonly' : ''}`} onDragEnd={() => setDrag(null)}>
      {shown.map(b => (
        <BlockRow
          key={b.id}
          block={b}
          number={numbers.get(b.id) ?? 0}
          readOnly={readOnly}
          events={events}
          pages={pages}
          videoTool={videoTool}
          pageId={pageId}
          toc={toc}
          onJump={jump}
          dropPos={drag && drag.over === b.id && drag.id !== b.id ? drag.pos : null}
          hasChildren={FOLD_TYPES.has(b.type) ? childrenRange(blocks, indexOf(blocks, b.id))[1] > indexOf(blocks, b.id) + 1 : false}
          onPatch={patch}
          onOpenPage={onOpenPage}
          onMenu={(id, el) => { const a = anchorOf(el); if (a) setMenu({ id, anchor: a }); }}
          onEmoji={(id, el) => { const a = anchorOf(el); if (a) setEmoji({ id, anchor: a }); }}
          onAddBelow={addBelow}
          onAddChild={id => {
            const list = blocksRef.current;
            const t = list.find(x => x.id === id);
            const nb = newBlock('text', { indent: (t?.indent ?? 0) + 1 });
            commit(insertAfter(list, id, nb), { id: nb.id, start: 0 });
          }}
          onRemove={id => { const prev = neighbour(id, -1); commit(remove(blocksRef.current, id), prev ? { id: prev.id, start: 'end' } : undefined); }}
          onFocusPrev={id => { const prev = neighbour(id, -1); if (prev) { focusReq.current = { id: prev.id, start: 'end' }; force(); } }}
          onDragStart={id => setDrag({ id, over: id, pos: 'after' })}
          onDragOver={(id, pos) => setDrag(d => (d && (d.over !== id || d.pos !== pos) ? { ...d, over: id, pos } : d))}
          onDrop={drop}
        />
      ))}
      {!readOnly ? <button type="button" className="hnt-editor-end" aria-label="Agregar un bloque al final" onClick={addAtEnd} /> : null}

      {slash ? (
        <SlashMenu items={slashItems} index={Math.min(slash.index, Math.max(0, slashItems.length - 1))} anchor={slash.anchor} container={container}
          onHover={i => setSlash(s => (s ? { ...s, index: i } : s))} onPick={c => void pick(c)} onClose={closeSlash} />
      ) : null}
      {menu && menuBlock ? <BlockMenu block={menuBlock} anchor={menu.anchor} container={container} onAction={a => act(menu.id, a)} onClose={() => setMenu(null)} /> : null}
      {emoji && emojiBlock ? (
        <Popover anchor={emoji.anchor} onClose={() => setEmoji(null)} label="Icono del destacado" className="hnt-pop--ipick" container={container}>
          <IconPicker value={emojiBlock.icon} onPick={ic => { patch(emoji.id, { icon: ic }); setEmoji(null); }} />
        </Popover>
      ) : null}
      {toolbar && !readOnly ? (
        <InlineToolbar state={toolbar} container={container}
          onMark={m => applyToolbar((r, s, e) => toggleMark(r, s, e, m))}
          onColor={c => applyToolbar((r, s, e) => setColor(r, s, e, c))}
          onLink={href => { applyToolbar((r, s, e) => setLink(r, s, e, href), false); }}
          onLinkOpen={open => setToolbar(t => (t ? { ...t, linkOpen: open } : t))} />
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- una fila (un bloque)

interface RowProps {
  block: Block; number: number; readOnly: boolean; events: EditableEvents; pages: readonly Summary[]; videoTool: boolean;
  pageId: string; toc: ReadonlyArray<{ id: string; level: 1 | 2 | 3; text: string }>; onJump: (id: string) => void;
  dropPos: 'before' | 'after' | null; hasChildren: boolean;
  onPatch: (id: string, p: Partial<Block>) => void; onOpenPage: (id: string) => void;
  onMenu: (id: string, el: HTMLElement) => void; onEmoji: (id: string, el: HTMLElement) => void;
  onAddBelow: (id: string) => void; onAddChild: (id: string) => void; onRemove: (id: string) => void; onFocusPrev: (id: string) => void;
  onDragStart: (id: string) => void; onDragOver: (id: string, pos: 'before' | 'after') => void; onDrop: (id: string, pos: 'before' | 'after') => void;
}

const LABEL: Partial<Record<BlockType, string>> = {
  text: 'Texto', h1: 'Título 1', h2: 'Título 2', h3: 'Título 3', bullet: 'Elemento de lista', number: 'Elemento numerado',
  todo: 'Tarea', toggle: 'Desplegable', quote: 'Cita', callout: 'Destacado',
  th1: 'Título desplegable 1', th2: 'Título desplegable 2', th3: 'Título desplegable 3',
};

const BlockRow = memo(function BlockRow(p: RowProps) {
  const { block: b, readOnly, events } = p;
  const lvl = b.indent ?? 0;
  const editable = (extra = '') => (
    <Editable block={b} events={events} readOnly={readOnly} className={extra}
      placeholder={PLACEHOLDER[b.type] ?? ''} label={LABEL[b.type] ?? 'Bloque'} />
  );
  let body: React.ReactNode;
  switch (b.type) {
    case 'bullet':
    case 'number':
      body = <div className="hnt-list"><span className="hnt-marker" aria-hidden="true">{marker(b.type, p.number, lvl)}</span>{editable()}</div>;
      break;
    case 'todo':
      body = (
        <div className={`hnt-todo ${b.checked ? 'is-done' : ''}`}>
          <input type="checkbox" className="hnt-check" checked={!!b.checked} disabled={readOnly} aria-label={b.checked ? 'Marcar como pendiente' : 'Marcar como hecha'}
            onChange={e => p.onPatch(b.id, { checked: e.target.checked })} />
          {editable()}
        </div>
      );
      break;
    case 'toggle':
    case 'th1':
    case 'th2':
    case 'th3':
      body = (
        <div className={`hnt-toggle ${b.type === 'toggle' ? '' : `hnt-toggle--${b.type}`}`}>
          <button type="button" className={`hnt-toggle-btn ${b.open ? 'is-open' : ''}`} aria-expanded={!!b.open} aria-label={b.open ? 'Cerrar desplegable' : 'Abrir desplegable'}
            disabled={readOnly} onClick={() => p.onPatch(b.id, { open: !b.open })}><ChevronIcon /></button>
          <div className="hnt-toggle-main">
            {editable(b.type === 'toggle' ? '' : `hnt-h${b.type[2]}`)}
            {b.open && !p.hasChildren && !readOnly ? <button type="button" className="hnt-toggle-empty" onClick={() => p.onAddChild(b.id)}>Desplegable vacío. Pulsa para añadir un bloque dentro.</button> : null}
          </div>
        </div>
      );
      break;
    case 'callout':
      body = (
        <div className="hnt-callout">
          <button type="button" className="hnt-callout-icon" disabled={readOnly} aria-label="Cambiar icono" onClick={e => p.onEmoji(b.id, e.currentTarget)}><Glyph icon={b.icon || '💡'} /></button>
          {editable()}
        </div>
      );
      break;
    case 'quote': body = <blockquote className="hnt-quote">{editable()}</blockquote>; break;
    case 'divider': body = <div className="hnt-divider" role="separator"><hr /></div>; break;
    case 'code': body = <CodeBlock block={b} readOnly={readOnly} onPatch={p.onPatch} onExitUp={() => p.onFocusPrev(b.id)} onRemoveEmpty={() => p.onRemove(b.id)} />; break;
    case 'equation': body = <EquationBlock block={b} readOnly={readOnly} onPatch={p.onPatch} />; break;
    case 'image': body = <ImageBlock block={b} readOnly={readOnly} onPatch={p.onPatch} onRemove={() => p.onRemove(b.id)} />; break;
    case 'bookmark': body = <BookmarkBlock block={b} readOnly={readOnly} onPatch={p.onPatch} />; break;
    case 'video': body = <VideoBlock block={b} readOnly={readOnly} videoTool={p.videoTool} onPatch={p.onPatch} />; break;
    case 'page': body = <PageLinkBlock block={b} pages={p.pages} onOpen={p.onOpenPage} />; break;
    case 'link': body = <LinkToPageBlock block={b} pageId={p.pageId} pages={p.pages} readOnly={readOnly} onPatch={p.onPatch} onOpen={p.onOpenPage} />; break;
    case 'table': body = <TableBlock block={b} readOnly={readOnly} onPatch={p.onPatch} />; break;
    case 'toc': body = <TocBlock entries={p.toc} onJump={p.onJump} />; break;
    case 'breadcrumb': body = <BreadcrumbBlock pageId={p.pageId} pages={p.pages} onOpen={p.onOpenPage} />; break;
    case 'file': body = <FileBlock block={b} readOnly={readOnly} onPatch={p.onPatch} />; break;
    case 'audio': body = <AudioBlock block={b} readOnly={readOnly} onPatch={p.onPatch} />; break;
    default: body = editable(b.type === 'text' ? '' : `hnt-${b.type}`);
  }
  return (
    <div
      className={`hnt-block hnt-b-${b.type} ${b.color ? `hnt-c-${b.color}` : ''} ${p.dropPos ? `is-drop-${p.dropPos}` : ''}`}
      style={{ '--hnt-indent': lvl } as React.CSSProperties}
      data-row={b.id}
      onDragOver={e => {
        if (!e.dataTransfer.types.includes('application/x-hnt-block')) return;
        e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect();
        p.onDragOver(b.id, e.clientY < r.top + r.height / 2 ? 'before' : 'after');
      }}
      onDrop={e => {
        if (!e.dataTransfer.types.includes('application/x-hnt-block')) return;
        e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect();
        p.onDrop(b.id, e.clientY < r.top + r.height / 2 ? 'before' : 'after');
      }}
    >
      {!readOnly ? (
        <div className="hnt-handle">
          <button type="button" className="hnt-handle-btn" aria-label="Agregar un bloque debajo" title="Agregar debajo" tabIndex={-1} onClick={() => p.onAddBelow(b.id)}><PlusIcon /></button>
          <button type="button" className="hnt-handle-btn hnt-grip" aria-label="Arrastra para mover o pulsa para ver acciones" title="Arrastra para mover · pulsa para acciones" draggable
            onDragStart={e => { e.dataTransfer.setData('application/x-hnt-block', b.id); e.dataTransfer.effectAllowed = 'move'; p.onDragStart(b.id); }}
            onClick={e => p.onMenu(b.id, e.currentTarget)}><GripIcon /></button>
        </div>
      ) : null}
      <div className="hnt-block-body">{body}</div>
    </div>
  );
});
