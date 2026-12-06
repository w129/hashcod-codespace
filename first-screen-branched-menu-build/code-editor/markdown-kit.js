import {editVisualDiagram} from './diagram-edit.mjs';
import {editDiagramStyle} from './diagram-styles.mjs';
import { DIAGRAM_SOURCE } from './hfm-diagram.mjs';
import { serializeMdTrace, findMdTraces, editMdTrace } from './trace-markdown.mjs';
// Markdown en el editor de código (docs/CODE_EDITOR.md): GFM (tablas, tachado, tareas) más «==resaltado==», los mandos de la barra
// de Markdown (negrita, cursiva, tachado, resaltar, código, títulos, listas, cita, enlace, imagen, tabla, bloque de código, aviso,
// línea, índice), sus atajos, qué formato hay donde está el cursor (para encender los botones) y los «controles de escritura»:
// «"» → ñ, «--» → —, «...» → …, «<<»/«>>» → «», (c) → ©, y ¿/¡ al cerrar la pregunta. Cada control es un paso propio del
// historial: Ctrl+Z justo después devuelve lo que se tecleó. Nunca tocan el código (bloques, `código`, enlaces).
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { syntaxTree, ensureSyntaxTree, syntaxHighlighting, HighlightStyle } from '@codemirror/language';
import { EditorView, ViewPlugin, keymap, Decoration, WidgetType, GutterMarker, gutter } from '@codemirror/view';
import { EditorSelection, Prec, StateField, RangeSet } from '@codemirror/state';
import { readFrontMatter, titleIconEdits, titleIcon, titleIconSvg, TITLE_ICON_SIZE } from './title-icons.mjs';
import { isolateHistory } from '@codemirror/commands';
import { Tag, tags as t } from '@lezer/highlight';
import { slugger } from './md-slug';

// ── «==resaltado==» (como en Obsidian, Typora y markdown-it-mark), con la misma regla de delimitadores que «~~tachado~~» ──────────
const markTag = Tag.define();
const PUNCT = /[\p{P}\p{S}]/u;
const HighlightDelim = { resolve: 'Highlight', mark: 'HighlightMark' };
const Highlight = {
  defineNodes: [{ name: 'Highlight', style: { 'Highlight/...': markTag } }, { name: 'HighlightMark', style: t.processingInstruction }],
  parseInline: [{
    name: 'Highlight',
    parse(cx, next, pos) {
      if (next !== 61 /* = */ || cx.char(pos + 1) !== 61 || cx.char(pos + 2) === 61) return -1;
      const before = cx.slice(pos - 1, pos), after = cx.slice(pos + 2, pos + 3);
      const sB = /\s|^$/.test(before), sA = /\s|^$/.test(after), pB = PUNCT.test(before), pA = PUNCT.test(after);
      return cx.addDelimiter(HighlightDelim, pos, pos + 2, !sA && (!pA || sB || pB), !sB && (!pB || sA || pA));
    },
    after: 'Emphasis',
  }],
};
const mdStyle = HighlightStyle.define([
  { tag: markTag, backgroundColor: 'var(--hce-mark, rgba(250, 204, 21, .4))', borderRadius: '2px' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: t.monospace, color: 'var(--hce-type, #953800)' },
  { tag: t.quote, color: 'var(--hce-com, #6e7781)' },
]);

// ── Qué hay en el texto ───────────────────────────────────────────────────────────────────────────────────────────────────────────
const INLINE = { bold: ['StrongEmphasis', '**'], italic: ['Emphasis', '*'], strike: ['Strikethrough', '~~'], highlight: ['Highlight', '=='], code: ['InlineCode', '`'] };
const MARK_OF = { StrongEmphasis: 'EmphasisMark', Emphasis: 'EmphasisMark', Strikethrough: 'StrikethroughMark', Highlight: 'HighlightMark', InlineCode: 'CodeMark' };
const CODE_NODES = new Set(['InlineCode', 'FencedCode', 'CodeBlock', 'CodeText', 'CodeInfo', 'HTMLBlock', 'HTMLTag', 'URL', 'LinkTitle', 'Autolink', 'Comment', 'CommentBlock']);
const LIST = /^(\s*)(?:([-*+]) \[[ xX]\] |([-*+]) |(\d+)[.)] )/;
const tree = (state, upto) => ensureSyntaxTree(state, upto, 120) || syntaxTree(state);

/** El nodo `name` que contiene la selección (con el cursor solo, estrictamente dentro: justo después de «**x**» ya no cuenta). */
function nodeAround(state, from, to, name) {
  const empty = from === to;
  for (const side of [1, -1]) {
    for (let n = tree(state, to).resolveInner(from, side); n; n = n.parent) {
      if (n.name !== name) continue;
      if (empty ? n.from < from && n.to > to : n.from <= from && n.to >= to) return n;
    }
  }
  return null;
}
const listKind = text => { const m = LIST.exec(text); return !m ? null : m[2] ? 'task' : m[3] ? 'bullet' : 'ordered'; };

/** Formatos donde está el cursor, para encender los botones de la barra. */
export function formatsAt(state) {
  const r = state.selection.main, text = state.doc.lineAt(r.head).text, kind = listKind(text);
  const f = {};
  for (const [k, [name]] of Object.entries(INLINE)) f[k] = Boolean(nodeAround(state, r.from, r.to, name));
  f.link = Boolean(nodeAround(state, r.from, r.to, 'Link'));
  f.heading = /^(#{1,6})(?:\s|$)/.exec(text)?.[1].length || 0;
  f.quote = /^\s*>/.test(text);
  f.bullet = kind === 'bullet'; f.ordered = kind === 'ordered'; f.task = kind === 'task';
  f.codeblock = Boolean(nodeAround(state, r.from, r.to, 'FencedCode'));
  return f;
}

// ── Mandos ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
function toggleInline(view, kind) {
  const [name, mark] = INLINE[kind], len = mark.length, { state } = view;
  const spec = state.changeByRange(range => {
    const node = nodeAround(state, range.from, range.to, name);
    const marks = node?.node.getChildren(MARK_OF[name]) || [];
    if (marks.length >= 2) {
      // Ya tiene ese formato: se quita (las dos marcas), la selección queda sobre el mismo texto.
      const a = marks[0], b = marks[marks.length - 1];
      const shift = pos => pos - (pos > a.from ? Math.min(pos, a.to) - a.from : 0) - (pos > b.from ? Math.min(pos, b.to) - b.from : 0);
      return { changes: [{ from: a.from, to: a.to }, { from: b.from, to: b.to }], range: EditorSelection.range(shift(range.anchor), shift(range.head)) };
    }
    if (range.empty) {
      // En medio de una palabra: se aplica a la palabra entera; si no, «****» con el cursor dentro para escribir.
      const word = state.wordAt(range.head);
      if (word && word.from < range.head && range.head < word.to) return { changes: [{ from: word.from, insert: mark }, { from: word.to, insert: mark }], range: EditorSelection.cursor(range.head + len) };
      return { changes: { from: range.head, insert: mark + mark }, range: EditorSelection.cursor(range.head + len) };
    }
    // Varias líneas: cada línea con texto por su cuenta (Markdown no cruza párrafos). Sin espacios dentro de las marcas.
    const changes = [];
    let added = 0, first = null, lastEnd = range.to;
    for (let l = state.doc.lineAt(range.from).number; l <= state.doc.lineAt(range.to).number; l++) {
      const line = state.doc.line(l), s = Math.max(line.from, range.from), e = Math.min(line.to, range.to);
      const text = state.sliceDoc(s, e), lead = text.length - text.trimStart().length, trail = text.length - text.trimEnd().length;
      if (!text.trim()) continue;
      changes.push({ from: s + lead, insert: mark }, { from: e - trail, insert: mark });
      if (first === null) first = s + lead;
      lastEnd = e - trail;
      added += 2 * len;
    }
    if (!changes.length) return { range };
    return { changes, range: EditorSelection.range(first + len, lastEnd + added - len) };
  });
  view.dispatch(state.update(spec, { scrollIntoView: true, userEvent: 'input.format' }));
  return true;
}

function selectedLines(state) {
  const out = [], seen = new Set();
  for (const r of state.selection.ranges) {
    for (let l = state.doc.lineAt(r.from).number; l <= state.doc.lineAt(r.to).number; l++) if (!seen.has(l)) { seen.add(l); out.push(state.doc.line(l)); }
  }
  return out.sort((a, b) => a.from - b.from);
}
function applyLines(view, changes) {
  const cs = view.state.changes(changes);
  view.dispatch({ changes: cs, selection: view.state.selection.map(cs, 1), scrollIntoView: true, userEvent: 'input.format' });
  return true;
}

function heading(view, level) {
  const changes = selectedLines(view.state).map(line => {
    const m = /^(#{1,6})(?:[ \t]+|$)/.exec(line.text), cur = m ? m[1].length : 0, next = cur === level ? 0 : level;
    return { from: line.from, to: line.from + (m ? m[0].length : 0), insert: next ? `${'#'.repeat(next)} ` : '' };
  });
  return applyLines(view, changes);
}

function quote(view) {
  const lines = selectedLines(view.state), full = lines.filter(l => l.text.trim());
  const all = full.length > 0 && full.every(l => /^\s*>/.test(l.text));
  return applyLines(view, lines.map(line => {
    if (all) { const m = /^(\s*)> ?/.exec(line.text); return m ? { from: line.from + m[1].length, to: line.from + m[0].length } : { from: line.from }; }
    return { from: line.from, insert: line.text.trim() || lines.length === 1 ? '> ' : '>' };
  }));
}

function list(view, kind) {
  const { state } = view, lines = selectedLines(state), full = lines.filter(l => l.text.trim());
  const all = full.length > 0 && full.every(l => listKind(l.text) === kind);
  // Una lista numerada sigue la cuenta de la de arriba.
  let n = 1;
  const prev = lines[0].number > 1 ? state.doc.line(lines[0].number - 1).text : '';
  const pm = /^\s*(\d+)[.)] /.exec(prev);
  if (pm) n = Number(pm[1]) + 1;
  const changes = [];
  for (const line of lines) {
    if (!line.text.trim() && lines.length > 1) continue;
    const m = /^(\s*)(?:[-*+] \[[ xX]\] |[-*+] |\d+[.)] )?/.exec(line.text);
    const insert = all ? '' : kind === 'bullet' ? '- ' : kind === 'task' ? '- [ ] ' : `${n++}. `;
    changes.push({ from: line.from + m[1].length, to: line.from + m[0].length, insert });
  }
  return applyLines(view, changes);
}

/** Inserta un bloque en líneas propias, separado por líneas en blanco; selecciona [selFrom, selTo) dentro del bloque. */
function block(view, text, selFrom = text.length, selTo = selFrom) {
  const { state } = view, r = state.selection.main, line = state.doc.lineAt(r.to);
  const nextFull = line.number < state.doc.lines && state.doc.line(line.number + 1).text.trim();
  const prevFull = line.number > 1 && state.doc.line(line.number - 1).text.trim();
  let at, pre;
  if (line.text.trim()) { at = line.to; pre = '\n\n'; } else { at = line.from; pre = prevFull ? '\n' : ''; }
  const post = nextFull ? '\n' : '';
  view.dispatch({ changes: { from: at, to: line.text.trim() ? at : line.to, insert: pre + text + post }, selection: EditorSelection.range(at + pre.length + selFrom, at + pre.length + selTo),
    scrollIntoView: true, userEvent: 'input.format' });
  return true;
}

function link(view, image) {
  const { state } = view, r = state.selection.main, text = state.sliceDoc(r.from, r.to), bang = image ? '!' : '';
  let insert, sel;
  if (/^https?:\/\/\S+$/.test(text)) { insert = `${bang}[](${text})`; sel = [bang.length + 1, bang.length + 1]; }
  else {
    const label = text || (image ? 'descripción' : 'texto del enlace');
    insert = `${bang}[${label}](https://)`;
    sel = text ? [insert.length - 9, insert.length - 1] : [bang.length + 1, bang.length + 1 + label.length];
  }
  view.dispatch({ changes: { from: r.from, to: r.to, insert }, selection: EditorSelection.range(r.from + sel[0], r.from + sel[1]), scrollIntoView: true, userEvent: 'input.format' });
  return true;
}

function codeBlock(view, lang = '') {
  const { state } = view, r = state.selection.main;
  if (r.empty) return block(view, `\`\`\`${lang}\n\n\`\`\``, 4 + lang.length);
  const from = state.doc.lineAt(r.from).from, to = state.doc.lineAt(r.to).to;
  view.dispatch({ changes: [{ from, insert: `\`\`\`${lang}\n` }, { from: to, insert: '\n```' }], selection: EditorSelection.cursor(from + 3 + lang.length), scrollIntoView: true, userEvent: 'input.format' });
  return true;
}

function table(view, { cols = 3, rows = 2 } = {}) {
  const head = Array.from({ length: cols }, (_, i) => `Columna ${i + 1}`);
  const w = head.map(h => h.length);
  const row = cells => `| ${cells.map((c, i) => c.padEnd(w[i])).join(' | ')} |`;
  const text = [row(head), `| ${w.map(n => '-'.repeat(n)).join(' | ')} |`, ...Array.from({ length: rows }, () => row(head.map(() => '')))].join('\n');
  return block(view, text, 2, 2 + head[0].length);
}

const ALERTS = ['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'];
function alert(view, type = 'NOTE') {
  if (!ALERTS.includes(type)) return false;
  const { state } = view, r = state.selection.main;
  if (r.empty) { const text = `> [!${type}]\n> `; return block(view, text); }
  const from = state.doc.lineAt(r.from).from, to = state.doc.lineAt(r.to).to;
  const body = state.sliceDoc(from, to).split('\n').map(l => (l.trim() ? `> ${l}` : '>')).join('\n');
  const insert = `> [!${type}]\n${body}`;
  view.dispatch({ changes: { from, to, insert }, selection: EditorSelection.cursor(from + insert.length), scrollIntoView: true, userEvent: 'input.format' });
  return true;
}

/** Títulos del documento (fuera de los bloques de código), en orden. */
export function headingsOf(doc) {
  const out = [];
  let fence = null;
  for (const line of String(doc).split('\n')) {
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (f) { if (!fence) fence = f[1][0]; else if (f[1][0] === fence) fence = null; continue; }
    if (fence) continue;
    const m = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) out.push({ level: m[1].length, text: m[2] });
  }
  return out;
}

/** Índice con enlaces a cada título (las anclas que pone la vista previa, como en GitHub). Sin títulos devuelve false. */
function toc(view) {
  const hs = headingsOf(view.state.doc.toString());
  if (!hs.length) return false;
  const slug = slugger(), withSlug = hs.map(h => ({ ...h, slug: slug(h.text) }));
  // Un único título 1 es el del documento: el índice empieza en los de nivel 2.
  const ones = withSlug.filter(h => h.level === 1).length, items = ones === 1 && withSlug.length > 1 ? withSlug.filter(h => h.level > 1) : withSlug;
  const base = Math.min(...items.map(h => h.level));
  const plain = s => s.replace(/[*_~=`]/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  const text = ['**Contenido**', '', ...items.map(h => `${'  '.repeat(h.level - base)}- [${plain(h.text)}](#${h.slug})`)].join('\n');
  return block(view, text);
}

/** Marca o desmarca la tarea número `index` (0…n) del documento, como las casillas de la vista previa. */
function toggleTask(view, index) {
  const { doc } = view.state;
  let fence = null, n = -1;
  for (let l = 1; l <= doc.lines; l++) {
    const line = doc.line(l), f = /^\s{0,3}(`{3,}|~{3,})/.exec(line.text);
    if (f) { if (!fence) fence = f[1][0]; else if (f[1][0] === fence) fence = null; continue; }
    if (fence) continue;
    const m = /^(\s*(?:>\s*)*[-*+]\s+\[)([ xX])\]/.exec(line.text);
    if (m && ++n === index) {
      const at = line.from + m[1].length;
      view.dispatch({ changes: { from: at, to: at + 1, insert: m[2] === ' ' ? 'x' : ' ' }, userEvent: 'input.format' });
      return true;
    }
  }
  return false;
}

/** Mando de la barra o del teclado. Devuelve true si cambió algo (toc: false si no hay títulos). */
export function runMarkdown(view, name, arg) {
  let ok;
  if (INLINE[name]) ok = toggleInline(view, name);
  else if (name === 'heading') ok = heading(view, Number(arg) || 0);
  else if (name === 'quote') ok = quote(view);
  else if (name === 'bullet' || name === 'ordered' || name === 'task') ok = list(view, name);
  else if (name === 'link') ok = link(view, false);
  else if (name === 'image') ok = link(view, true);
  else if (name === 'codeblock') ok = codeBlock(view, arg || '');
  else if (name === 'python-block' || name === 'java-block' || name === 'c-block') {
    const {state}=view, pos=state.selection.main.to;
    if(inCode(state,pos))return false;
    const lang=name==='c-block'?'c':name==='java-block'?'java':'python';
    ok=block(view,'```'+lang+'\n\n```',4+lang.length);
  }
  else if(name==='repo-card'){
    if(inCode(view.state,view.state.selection.main.to))return false;
    const prefix='~~~hashcod-repo\n',url='https://github.com/owner/repository';
    ok=block(view,prefix+url+'\n~~~',prefix.length,prefix.length+url.length);
  }
  else if(name==='diagram-block'){
    if(inCode(view.state,view.state.selection.main.to))return false;
    const prefix='~~~hashcod-diagram\n';
    const titleAt=DIAGRAM_SOURCE.indexOf('"Inicio"')+1;
    ok=block(view,prefix+DIAGRAM_SOURCE+'\n~~~',prefix.length+titleAt,prefix.length+titleAt+'Inicio'.length);
  }
  else if (name === 'table') ok = table(view, arg);
  else if (name === 'hr') ok = block(view, '---');
  else if (name === 'alert') ok = alert(view, arg);
  else if (name === 'trace') {
    const doc = view.state.doc.toString(), pos = view.state.selection.main.to;
    const text = typeof arg?.text === 'string' ? arg.text : serializeMdTrace(arg || {});
    const inside = findMdTraces(doc).find(t => pos >= t.from && pos <= t.to);
    if (inside) {
      view.dispatch({ changes:{from:inside.to,insert:'\n\n'+text+'\n'}, selection:{anchor:inside.to+2+text.length}, scrollIntoView:true,userEvent:'input.format' }); ok=true;
    } else if (inCode(view.state,pos)) return false;
    else {
      const titleAt = text.indexOf('\n',text.indexOf('\n')+1)+1;
      const titleEnd = text.indexOf('\n',titleAt);
      ok = block(view,text,titleAt,titleEnd<0?titleAt:titleEnd);
    }
  }
  else if(name==='diagramVisual'){
    const change=editVisualDiagram(view.state.doc.toString(),arg);
    if(!change)return false;
    view.dispatch({changes:change,userEvent:'input.format'});return true;
  }
  else if(name==='diagramStyle'){
    const change=editDiagramStyle(view.state.doc.toString(),arg);
    if(!change)return false;
    view.dispatch({changes:change,userEvent:'input.format'});return true;
  }
  else if (name === 'traceUpdate') {
    const change=editMdTrace(view.state.doc.toString(),arg?.id,arg?.patch||{});
    if (!change) return false;
    view.dispatch({changes:change,userEvent:'input.format'}); return true;
  }
  else if (name === 'toc') ok = toc(view);
  else if (name === 'toggleTask') return toggleTask(view, Number(arg));
  else return false;
  if (ok) view.focus();
  return ok;
}

// ── Controles de escritura ────────────────────────────────────────────────────────────────────────────────────────────────────────
const inCode = (state, pos) => { for (let n = tree(state, pos).resolveInner(pos, -1); n; n = n.parent) if (CODE_NODES.has(n.name)) return true; return false; };

function rulesExtension(getRules) {
  const caps = { lock: false };
  return [
    EditorView.domEventHandlers({ keydown: e => { caps.lock = Boolean(e.getModifierState?.('CapsLock')); return false; } }),
    Prec.highest(EditorView.inputHandler.of((view, from, to, text) => {
      // ¡ and ¿ are one character each. They are not brackets: a later close-brackets handler must not pair them.
      if ((text === '¡' || text === '¿') && view.state.selection.ranges.length === 1 && !view.composing) {
        view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: 'input.type' });
        return true;
      }
      const r = getRules();
      if (!r || text.length !== 1 || view.state.selection.ranges.length !== 1 || view.composing) return false;
      const { state } = view, line = state.doc.lineAt(from), before = state.sliceDoc(line.from, from);
      // Nunca dentro de código, de un `código` a medio escribir ni de la dirección de un enlace.
      if (inCode(state, from) || (before.match(/`/g) || []).length % 2 || /\]\([^)]*$/.test(before)) return false;
      let change = null;
      if (text === '"' && r.enye) {
        const word = /\p{L}+$/u.exec(before)?.[0] || '';
        const upper = caps.lock || (word.length >= 2 && word === word.toUpperCase() && word !== word.toLowerCase());
        change = { from, to: from + 1, insert: upper ? 'Ñ' : 'ñ' };
      } else if (text === '-' && r.dashes && before.endsWith('-') && /[\p{L}\p{N}]/u.test(before.slice(0, -1))) change = { from: from - 1, to: from + 1, insert: '—' };
      else if (text === '.' && r.ellipsis && before.endsWith('..')) change = { from: from - 2, to: from + 1, insert: '…' };
      else if (text === '<' && r.guillemets && before.endsWith('<')) change = { from: from - 1, to: from + 1, insert: '«' };
      else if (text === '>' && r.guillemets && before.endsWith('>') && /[\p{L}\p{N}]/u.test(before)) change = { from: from - 1, to: from + 1, insert: '»' };
      else if (text === ')' && r.symbols) {
        const m = /\((c|r|tm)$/i.exec(before);
        if (m) change = { from: from - m[0].length, to: from + 1, insert: { c: '©', r: '®', tm: '™' }[m[1].toLowerCase()] };
      } else if ((text === '?' || text === '!') && r.inverted && /[\p{L}\p{N}"'»)]$/u.test(before)) {
        // ¿/¡ al principio de la oración (después del último punto, o del inicio de la línea sin sus marcas de Markdown).
        const open = text === '?' ? '¿' : '¡';
        const lead = /^\s*(?:(?:#{1,6}|>|[-*+](?: \[[ xX]\])?|\d+[.)])\s+)*/.exec(before)[0].length;
        let start = lead;
        for (let i = before.length - 1; i >= lead; i--) if ('.!?¡¿…:;'.includes(before[i])) { start = i + 1; break; }
        while (start < before.length && /\s/.test(before[start])) start++;
        const sentence = before.slice(start);
        if (/\p{L}/u.test(sentence) && !sentence.includes(open)) change = { from: line.from + start, to: line.from + start, insert: open, after: 1 };
      }
      if (!change) return false;
      // 1) Lo tecleado, como siempre; 2) el cambio, como paso propio del historial (Ctrl+Z devuelve lo tecleado). Un «)» que ya
      // cerró solo el editor (al teclear «(») no se duplica: se pasa por encima, como hace el cierre automático.
      const over = text === ')' && from === to && state.sliceDoc(from, from + 1) === ')';
      view.dispatch(over ? { selection: { anchor: from + 1 }, userEvent: 'select' } : { changes: { from, to, insert: text }, selection: { anchor: from + 1 }, userEvent: 'input.type' });
      const cursor = change.after ? from + 1 + change.insert.length : change.from + change.insert.length;
      view.dispatch({ changes: { from: change.from, to: change.to, insert: change.insert }, selection: { anchor: cursor }, annotations: isolateHistory.of('full'), userEvent: 'input.autocorrect' });
      return true;
    })),
  ];
}

function reporter(onFormats) {
  let last = '';
  const emit = state => { const f = formatsAt(state), key = JSON.stringify(f); if (key !== last) { last = key; onFormats?.(f); } };
  return ViewPlugin.fromClass(class {
    constructor(view) { emit(view.state); }
    update(u) { if (u.docChanged || u.selectionSet || syntaxTree(u.state) !== syntaxTree(u.startState)) emit(u.state); }
    destroy() { onFormats?.(null); }
  });
}

const run = name => view => runMarkdown(view, name);
const markdownKeymap = Prec.high(keymap.of([
  { key: 'Mod-b', run: run('bold'), preventDefault: true },
  { key: 'Mod-i', run: run('italic'), preventDefault: true },
  { key: 'Mod-Shift-x', run: run('strike'), preventDefault: true },
  { key: 'Mod-Shift-h', run: run('highlight'), preventDefault: true },
  { key: 'Mod-e', run: run('code'), preventDefault: true },
  { key: 'Mod-k', run: run('link'), preventDefault: true },
  { key: 'Mod-Shift-7', run: run('ordered'), preventDefault: true },
  { key: 'Mod-Shift-8', run: run('bullet'), preventDefault: true },
  { key: 'Mod-Shift-9', run: run('task'), preventDefault: true },
  ...[0, 1, 2, 3, 4, 5, 6].map(n => ({ key: `Mod-Alt-${n}`, run: view => runMarkdown(view, 'heading', n), preventDefault: true })),
]));

// ── Icono del título (cabecera «---»): botón en el canal de números, icono al final de la fila del título ────────────────────────
class TitleIconWidget extends WidgetType {
  constructor(id, color, size) { super(); this.id = id; this.color = color; this.size = size; }
  eq(o) { return o.id === this.id && o.color === this.color && o.size === this.size; }
  toDOM(view) {
    const s = view.dom.ownerDocument.createElement('span');
    s.className = 'hce-title-icon';
    s.title = `Icono del título: ${titleIcon(this.id)?.name || this.id} (tócalo para cambiarlo)`;
    s.dataset.icon = this.id;
    if (this.color) s.dataset.color = this.color;
    s.dataset.size = String(this.size);
    s.append(titleIconSvg(view.dom.ownerDocument, this.id, this.color, this.size));
    return s;
  }
  ignoreEvent() { return false; }
}
const titleIconField = StateField.define({
  create: state => titleIconDeco(state),
  update: (deco, tr) => (tr.docChanged ? titleIconDeco(tr.state) : deco),
  provide: f => EditorView.decorations.from(f),
});
function titleIconDeco(state) {
  const fm = readFrontMatter(state.sliceDoc(0, Math.min(state.doc.length, 20000)));
  if (!fm?.icon || !fm.title) return Decoration.none;
  // Al final de la fila (flota a la derecha de la línea del título); la línea crece si el icono es más alto que ella.
  const line = state.doc.line(fm.title.line);
  return Decoration.set([
    Decoration.line({ class: 'hce-title-line', attributes: { style: `--hce-ti-size:${fm.size}px` } }).range(line.from),
    Decoration.widget({ widget: new TitleIconWidget(fm.icon, fm.color, fm.size), side: 1 }).range(line.to),
  ], true);
}
class TitleIconTrigger extends GutterMarker {
  constructor(set) { super(); this.set = set; }
  eq(o) { return o.set === this.set; }
  toDOM(view) {
    const d = view.dom.ownerDocument, b = d.createElement('button');
    b.type = 'button'; b.className = `hce-ti-btn${this.set ? ' is-set' : ''}`;
    b.title = this.set ? 'Cambiar el icono del título' : 'Poner un icono al título';
    b.setAttribute('aria-label', b.title);
    b.append(titleIconSvg(d, 'african-tree', null, 13));
    return b;
  }
}
/** El botón (árbol africano) junto al número del título de la cabecera «---»; al tocarlo, onOpen(botón). Va en su propia columna. */
export function titleIconGutter(onOpen) {
  const open = el => { onOpen?.(el); return true; };
  return gutter({
    class: 'hce-ti-gutter',
    markers: view => {
      const fm = readFrontMatter(view.state.sliceDoc(0, Math.min(view.state.doc.length, 20000)));
      return fm?.title ? RangeSet.of([new TitleIconTrigger(Boolean(fm.icon)).range(view.state.doc.line(fm.title.line).from)]) : RangeSet.empty;
    },
    lineMarkerChange: u => u.docChanged,
    domEventHandlers: { mousedown: (view, line, e) => { const b = e.target.closest?.('.hce-ti-btn'); if (!b) return false; e.preventDefault(); return open(b); } },
  });
}
const titleIconClicks = onOpen => EditorView.domEventHandlers({
  mousedown(e) { const s = e.target.closest?.('.hce-title-icon'); if (!s) return false; e.preventDefault(); onOpen?.(s); return true; },
});
/** Pone (o quita, con id null) el icono del título en la cabecera; Ctrl+Z lo deshace. false si no hay cabecera «---». */
export function setTitleIcon(view, id, color, size) {
  const plan = titleIconEdits(view.state.doc.toString(), id, color, size);
  if (!plan) return false;
  const { doc } = view.state, changes = [];
  for (const { line, text } of plan.edits) {
    const l = doc.line(line);
    changes.push(text === null ? { from: l.from, to: Math.min(doc.length, l.to + 1) } : { from: l.from, to: l.to, insert: text });
  }
  if (plan.add.length) changes.push({ from: doc.line(plan.closeLine).from, insert: `${plan.add.join('\n')}\n` });
  if (!changes.length) return false;
  view.dispatch({ changes, userEvent: 'input.format' });
  return true;
}

/** Todo lo de Markdown para el editor: gramática GFM con resaltado, atajos, controles y aviso de formatos. */
export function markdownExtension({ getRules, onFormats, onTitleIcon }) {
  return [markdown({ base: markdownLanguage, extensions: [Highlight] }), syntaxHighlighting(mdStyle), markdownKeymap, rulesExtension(getRules), reporter(onFormats), titleIconField, titleIconClicks(onTitleIcon)];
}
