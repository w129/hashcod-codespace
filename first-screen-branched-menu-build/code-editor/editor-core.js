// Núcleo del editor de código de la pantalla principal (CodeEditor.jsx, docs/CODE_EDITOR.md): CodeMirror 6 (MIT, codemirror.net)
// con resaltado de 18 lenguajes, números de línea, plegado, búsqueda y reemplazo, autocompletado, cierre de paréntesis,
// varios cursores, deshacer/rehacer y líneas resaltadas (clic en el número de línea), como las «highlighted» del CodeBlock de
// shadcn. Va en su propio paquete (components/code-editor.bundle.js) y se carga solo cuando el editor aparece en pantalla.
import { EditorState, Compartment, StateField, StateEffect, RangeSetBuilder, Annotation } from '@codemirror/state';
import {
  EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, dropCursor,
  rectangularSelection, crosshairCursor, highlightSpecialChars, Decoration, GutterMarker, gutterLineClass,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import {
  foldGutter, foldKeymap, indentOnInput, bracketMatching, syntaxHighlighting, HighlightStyle, StreamLanguage, indentUnit, foldAll, unfoldAll,
} from '@codemirror/language';
import { searchKeymap, highlightSelectionMatches, search, openSearchPanel, gotoLine } from '@codemirror/search';
import { autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { tags as t } from '@lezer/highlight';
import { liveTranslate, liveTranslateTheme } from './live-translate.js';
// Cada lenguaje se descarga solo cuando hace falta (un trozo aparte por gramática).
const legacy = (load, pick) => load().then(m => StreamLanguage.define(pick(m)));
const LANGS = {
  ts: () => import('@codemirror/lang-javascript').then(m => m.javascript({ typescript: true })),
  tsx: () => import('@codemirror/lang-javascript').then(m => m.javascript({ typescript: true, jsx: true })),
  js: () => import('@codemirror/lang-javascript').then(m => m.javascript()),
  jsx: () => import('@codemirror/lang-javascript').then(m => m.javascript({ jsx: true })),
  py: () => import('@codemirror/lang-python').then(m => m.python()),
  html: () => import('@codemirror/lang-html').then(m => m.html()),
  css: () => import('@codemirror/lang-css').then(m => m.css()),
  json: () => import('@codemirror/lang-json').then(m => m.json()),
  // Markdown con GFM, «==resaltado==», la barra de Markdown y los controles de escritura (code-editor/markdown-kit.js).
  md: ctx => import('./markdown-kit.js').then(kit => { mdKit = kit; return ctx.markdown(kit); }),
  php: () => import('@codemirror/lang-php').then(m => m.php()),
  sql: () => import('@codemirror/lang-sql').then(m => m.sql()),
  java: () => import('@codemirror/lang-java').then(m => m.java()),
  cpp: () => import('@codemirror/lang-cpp').then(m => m.cpp()),
  rs: () => import('@codemirror/lang-rust').then(m => m.rust()),
  go: () => import('@codemirror/lang-go').then(m => m.go()),
  xml: () => import('@codemirror/lang-xml').then(m => m.xml()),
  yaml: () => import('@codemirror/lang-yaml').then(m => m.yaml()),
  sh: () => legacy(() => import('@codemirror/legacy-modes/mode/shell'), m => m.shell),
  rb: () => legacy(() => import('@codemirror/legacy-modes/mode/ruby'), m => m.ruby),
  swift: () => legacy(() => import('@codemirror/legacy-modes/mode/swift'), m => m.swift),
  kt: () => legacy(() => import('@codemirror/legacy-modes/mode/clike'), m => m.kotlin),
  // Gramáticas añadidas para los lenguajes de Hashcod Command (code-editor/languages.js).
  c: () => legacy(() => import('@codemirror/legacy-modes/mode/clike'), m => m.c),
  cs: () => legacy(() => import('@codemirror/legacy-modes/mode/clike'), m => m.csharp),
  dart: () => legacy(() => import('@codemirror/legacy-modes/mode/clike'), m => m.dart),
  scala: () => legacy(() => import('@codemirror/legacy-modes/mode/clike'), m => m.scala),
  coffee: () => legacy(() => import('@codemirror/legacy-modes/mode/coffeescript'), m => m.coffeeScript),
  lisp: () => legacy(() => import('@codemirror/legacy-modes/mode/commonlisp'), m => m.commonLisp),
  dockerfile: () => legacy(() => import('@codemirror/legacy-modes/mode/dockerfile'), m => m.dockerFile),
  erlang: () => legacy(() => import('@codemirror/legacy-modes/mode/erlang'), m => m.erlang),
  haskell: () => legacy(() => import('@codemirror/legacy-modes/mode/haskell'), m => m.haskell),
  julia: () => legacy(() => import('@codemirror/legacy-modes/mode/julia'), m => m.julia),
  lua: () => legacy(() => import('@codemirror/legacy-modes/mode/lua'), m => m.lua),
  octave: () => legacy(() => import('@codemirror/legacy-modes/mode/octave'), m => m.octave),
  pascal: () => legacy(() => import('@codemirror/legacy-modes/mode/pascal'), m => m.pascal),
  perl: () => legacy(() => import('@codemirror/legacy-modes/mode/perl'), m => m.perl),
  powershell: () => legacy(() => import('@codemirror/legacy-modes/mode/powershell'), m => m.powerShell),
  r: () => legacy(() => import('@codemirror/legacy-modes/mode/r'), m => m.r),
  vb: () => legacy(() => import('@codemirror/legacy-modes/mode/vb'), m => m.vb),
  d: () => legacy(() => import('@codemirror/legacy-modes/mode/d'), m => m.d),
  crystal: () => legacy(() => import('@codemirror/legacy-modes/mode/crystal'), m => m.crystal),
  haxe: () => legacy(() => import('@codemirror/legacy-modes/mode/haxe'), m => m.haxe),
  txt: () => Promise.resolve([]),
};

let mdKit = null;

// Colores (tokens zinc de la plataforma; la paleta de sintaxis sigue la de github-light, legible sobre blanco).
const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.operatorKeyword, t.definitionKeyword], color: 'var(--hce-kw, #cf222e)' },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--hce-str, #0a3069)' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--hce-num, #0550ae)' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: 'var(--hce-com, #6e7781)', fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName))], color: 'var(--hce-fn, #8250df)' },
  { tag: [t.typeName, t.className, t.namespace, t.standard(t.typeName)], color: 'var(--hce-type, #953800)' },
  { tag: [t.propertyName, t.attributeName], color: 'var(--hce-prop, #0550ae)' },
  { tag: [t.tagName, t.angleBracket], color: 'var(--hce-tag, #116329)' },
  { tag: [t.variableName, t.definition(t.variableName)], color: 'var(--hce-var, #24292f)' },
  { tag: [t.operator, t.punctuation, t.separator, t.bracket], color: 'var(--hce-punct, #57606a)' },
  { tag: [t.heading], color: 'var(--hce-num, #0550ae)', fontWeight: '600' },
  { tag: [t.emphasis], fontStyle: 'italic' }, { tag: [t.strong], fontWeight: '600' },
  { tag: [t.link, t.url], color: 'var(--hce-str, #0a3069)', textDecoration: 'underline' },
  { tag: [t.meta, t.processingInstruction], color: 'var(--hce-com, #6e7781)' },
  { tag: t.invalid, color: 'var(--hce-kw, #82071e)' },
]);

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: 'var(--hce-font-size, 12.5px)', backgroundColor: 'transparent', color: 'var(--hce-fg, #18181b)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: '"SFMono-Regular",ui-monospace,Menlo,Consolas,"Liberation Mono",monospace', lineHeight: '1.65' },
  '.cm-content': { padding: '8px 0', caretColor: 'var(--hce-cursor, #0a0a0a)' },
  '.cm-line': { padding: '0 14px 0 10px' },
  // Los números quedan fijos a la izquierda (CodeMirror los pega al desplazar de lado) y con fondo: el texto no se ve detrás.
  '.cm-gutters': { backgroundColor: 'var(--hce-editor-bg, #fff)', border: 'none', borderRight: '1px solid var(--hce-gutter-line, transparent)', color: 'var(--hce-gutter, #a1a1aa)', zIndex: '3' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 6px 0 12px', minWidth: '28px', cursor: 'pointer', fontVariantNumeric: 'tabular-nums' },
  '.cm-lineNumbers .cm-gutterElement:hover': { color: 'var(--hce-fg, #52525b)' },
  '.cm-activeLine': { backgroundColor: 'var(--hce-active, rgba(244,244,245,.65))' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--hce-fg, #18181b)' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': { backgroundColor: 'rgba(59,130,246,.2) !important' },
  '.cm-cursor': { borderLeftColor: 'var(--hce-cursor, #0a0a0a)', borderLeftWidth: '1.5px' },
  '.cm-matchingBracket': { backgroundColor: 'rgba(34,197,94,.18)', outline: '1px solid rgba(34,197,94,.4)' },
  '.cm-selectionMatch': { backgroundColor: 'rgba(250,204,21,.25)' },
  // Arriba, a la altura del número de línea (si la fila crece por un icono grande, el botón no baja al centro).
  '.hce-ti-gutter .cm-gutterElement': { display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 'calc((1.65em - 18px) / 2) 1px 0' },
  '.hce-ti-btn': { display: 'grid', placeItems: 'center', width: '18px', height: '18px', padding: '0', border: '0', borderRadius: '5px', background: 'none', color: 'var(--hce-gutter, #a1a1aa)', cursor: 'pointer' },
  '.hce-ti-btn:hover, .hce-ti-btn.is-set': { color: 'var(--hce-fg, #18181b)' },
  '.hce-ti-btn:hover': { backgroundColor: 'var(--hce-active, rgba(244,244,245,.9))' },
  // Icono del título: al final de la fila (flota a la derecha), centrado con la línea; si es más grande, la línea crece.
  // La fila del título reserva a la derecha el sitio del icono (así nunca se monta sobre el texto ni baja de línea).
  '.cm-line.hce-title-line': { position: 'relative', minHeight: 'max(1.65em, calc(var(--hce-ti-size, 18px) + 8px))', paddingRight: 'calc(var(--hce-ti-size, 18px) + 24px)' },
  '.hce-title-icon': { position: 'absolute', right: '8px', top: '50%', transform: 'translateY(-50%)', display: 'flex', color: 'var(--hce-fg, #18181b)', cursor: 'pointer', borderRadius: '4px' },
  '.hce-title-icon:hover': { backgroundColor: 'var(--hce-active, rgba(244,244,245,.9))' },
  '.cm-foldGutter .cm-gutterElement': { padding: '0 4px', color: '#a1a1aa', cursor: 'pointer' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--hce-panel, #f4f4f5)', border: '1px solid var(--hce-line, #e4e4e7)', color: 'var(--hce-gutter, #71717a)', borderRadius: '4px', padding: '0 4px' },
  // Líneas resaltadas, como las «highlighted» del CodeBlock: fondo suave y barra a la izquierda.
  '.cm-line.hce-hl': { backgroundColor: 'var(--hce-hl-bg, rgba(59,130,246,.08))', boxShadow: 'inset 2px 0 0 var(--hce-hl-bar, #3b82f6)' },
  '.cm-gutterElement.hce-hl-gutter': { color: 'var(--hce-hl-bar, #2563eb)', fontWeight: '600', backgroundImage: 'linear-gradient(var(--hce-hl-bg, rgba(59,130,246,.08)), var(--hce-hl-bg, rgba(59,130,246,.08)))' },
  '.cm-tooltip': { border: '1px solid var(--hce-line, #e4e4e7)', borderRadius: '8px', backgroundColor: 'var(--hce-surface, #fff)', color: 'var(--hce-fg, #18181b)', boxShadow: '0 12px 30px -12px rgba(9,9,11,.3)', overflow: 'hidden' },
  '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: '#0a0a0a', color: '#fff' },
  '.cm-panels': { backgroundColor: 'var(--hce-panel, #fafafa)', color: 'var(--hce-fg, #18181b)' },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--hce-line, #e4e4e7)' },
  '.cm-search': { padding: '8px 10px', fontSize: '12px', display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' },
  '.cm-search input, .cm-search button': { fontFamily: 'inherit', fontSize: '12px', borderRadius: '6px' },
  '.cm-textfield': { border: '1px solid var(--hce-line, #e4e4e7)', padding: '4px 8px', backgroundColor: 'var(--hce-surface, #fff)', color: 'var(--hce-fg, #18181b)' },
  '.cm-button': { border: '1px solid var(--hce-line, #e4e4e7)', backgroundImage: 'none', backgroundColor: 'var(--hce-surface, #fff)', color: 'var(--hce-fg, #18181b)', padding: '4px 8px', cursor: 'pointer' },
  '.cm-panel.cm-search [name=close]': { fontSize: '16px', padding: '0 6px' },
});

// La búsqueda, el plegado y el resto de textos de CodeMirror, en español.
const PHRASES = {
  'Find': 'Buscar', 'Replace': 'Reemplazar', 'next': 'siguiente', 'previous': 'anterior', 'all': 'todas', 'match case': 'mayúsculas',
  'regexp': 'expresión regular', 'by word': 'palabra completa', 'replace': 'reemplazar', 'replace all': 'reemplazar todas', 'close': 'cerrar',
  'current match': 'coincidencia actual', 'replaced $ matches': '$ reemplazos', 'replaced match on line $': 'reemplazada en la línea $',
  'on line': 'en la línea', 'Go to line': 'Ir a la línea', 'go': 'ir', 'Folded lines': 'Líneas plegadas', 'Unfolded lines': 'Líneas desplegadas',
  'to': 'a', 'folded code': 'código plegado', 'unfold': 'desplegar', 'Fold line': 'Plegar línea', 'Unfold line': 'Desplegar línea',
  'Completions': 'Sugerencias', 'Selection deleted': 'Selección borrada',
};

// Cambios hechos por el programa (cargar otro archivo): no son «la persona escribió» y no se guardan sobre el archivo anterior.
const programmatic = Annotation.define();

// Líneas resaltadas: un conjunto de números de línea (1…n) como estado del editor.
const setHighlighted = StateEffect.define();
const highlightedField = StateField.define({
  create: () => new Set(),
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setHighlighted)) return new Set(e.value);
    if (!tr.docChanged || value.size === 0) return value;
    // Si cambia el texto, cada línea resaltada sigue a su contenido.
    const next = new Set();
    for (const n of value) {
      if (n > tr.startState.doc.lines) continue;
      const pos = tr.changes.mapPos(tr.startState.doc.line(n).from, 1);
      next.add(tr.state.doc.lineAt(pos).number);
    }
    return next;
  },
  provide: field => [
    EditorView.decorations.from(field, set => view => {
      const b = new RangeSetBuilder();
      [...set].sort((a, c) => a - c).forEach(n => { if (n <= view.state.doc.lines) b.add(view.state.doc.line(n).from, view.state.doc.line(n).from, Decoration.line({ class: 'hce-hl' })); });
      return b.finish();
    }),
  ],
});
const hlMarker = new (class extends GutterMarker { elementClass = 'hce-hl-gutter'; })();
const hlGutter = gutterLineClass.compute([highlightedField], state => {
  const b = new RangeSetBuilder();
  [...state.field(highlightedField)].sort((a, c) => a - c).forEach(n => { if (n <= state.doc.lines) b.add(state.doc.line(n).from, state.doc.line(n).from, hlMarker); });
  return b.finish();
});

/**
 * Monta el editor en `parent`. Devuelve los mandos que usa la interfaz.
 * opts: { doc, lang, wrap, highlighted:number[], onChange(doc), onCursor({line,col,sel,lines}), onHighlight(number[]), onSave() }
 */
export function mount(parent, opts) {
  const langC = new Compartment(), wrapC = new Compartment(), readOnlyC = new Compartment(), titleGutterC = new Compartment(), translateC = new Compartment();
  const emitCursor = view => {
    const sel = view.state.selection.main, line = view.state.doc.lineAt(sel.head);
    opts.onCursor?.({ line: line.number, col: sel.head - line.from + 1, sel: Math.abs(sel.to - sel.from), lines: view.state.doc.lines, cursors: view.state.selection.ranges.length });
  };
  const toggleLine = (view, lineNo) => {
    const cur = new Set(view.state.field(highlightedField));
    cur.has(lineNo) ? cur.delete(lineNo) : cur.add(lineNo);
    view.dispatch({ effects: setHighlighted.of([...cur]) });
    opts.onHighlight?.([...cur].sort((a, b) => a - b));
    return true;
  };
  // El editor vive en un Shadow DOM: ahí CodeMirror pone sus estilos con hojas construidas (adoptedStyleSheets), que la CSP de la
  // página no bloquea aunque el documento traiga nonces de otra respuesta (al entrar por el candado), y ningún CSS de la plataforma
  // lo desordena.
  const shadow = parent.shadowRoot || parent.attachShadow({ mode: 'open' });
  shadow.replaceChildren();
  const frame = new CSSStyleSheet();
  frame.replaceSync(':host{display:block;height:100%;min-height:0}.hce-root{height:100%}');
  shadow.adoptedStyleSheets = [frame];
  const holder = document.createElement('div');
  holder.className = 'hce-root';
  shadow.appendChild(holder);
  const view = new EditorView({
    parent: holder,
    root: shadow,
    state: EditorState.create({
      doc: opts.doc || '',
      extensions: [
        EditorState.phrases.of(PHRASES),
        lineNumbers({ domEventHandlers: { mousedown: (v, block) => toggleLine(v, v.state.doc.lineAt(block.from).number) } }),
        // Columna del botón del icono del título (solo en Markdown con cabecera «---»; sin marca no ocupa ancho).
        titleGutterC.of([]),
        translateC.of([]), // «Traducir al inglés mientras escribes» (apagado hasta que la barra lo encienda)
        foldGutter({ markerDOM: open => { const s = document.createElement('span'); s.textContent = open ? '▾' : '▸'; s.title = open ? 'Plegar' : 'Desplegar'; return s; } }),
        highlightActiveLineGutter(), highlightSpecialChars(), history(), drawSelection(), dropCursor(),
        EditorState.allowMultipleSelections.of(true), indentOnInput(), indentUnit.of('  '), bracketMatching(), closeBrackets(),
        autocompletion(), rectangularSelection(), crosshairCursor(), highlightActiveLine(), highlightSelectionMatches(),
        search({ top: false }), syntaxHighlighting(highlight), theme, highlightedField, hlGutter,
        keymap.of([
          { key: 'Mod-s', preventDefault: true, run: () => { opts.onSave?.(); return true; } },
          // Atajos del IDE: ejecutar, paleta de comandos y formatear (los de VS Code).
          { key: 'Mod-Enter', preventDefault: true, run: () => { opts.onRun?.(); return true; } },
          { key: 'Mod-Shift-p', preventDefault: true, run: () => { opts.onPalette?.(); return true; } },
          { key: 'Shift-Alt-f', preventDefault: true, run: () => { opts.onFormat?.(); return true; } },
          ...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, indentWithTab,
        ]),
        langC.of([]),
        wrapC.of(opts.wrap ? EditorView.lineWrapping : []),
        readOnlyC.of(EditorState.readOnly.of(false)),
        EditorView.contentAttributes.of({ 'aria-label': 'MCSI skill-creation', spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off' }),
        EditorView.updateListener.of(u => {
          if (u.docChanged && !u.transactions.some(tr => tr.annotation(programmatic))) opts.onChange?.(u.state.doc.toString());
          if (u.docChanged || u.selectionSet) emitCursor(u.view);
        }),
      ],
    }),
  });
  if (opts.highlighted?.length) view.dispatch({ effects: setHighlighted.of(opts.highlighted) });
  // El resaltado llega cuando se descarga su gramática; si mientras tanto se cambia de lenguaje, gana el último.
  let langSeq = 0, mdSeq = 0, mdRules = { ...(opts.mdRules || {}) };
  // Cada carga de Markdown trae su aviso de formatos; el «ya no es Markdown» (null) solo cuenta si es de la carga vigente.
  const onTitleIcon = el => opts.onTitleIcon?.(el);
  const ctx = { markdown: kit => { const id = ++mdSeq; return kit.markdownExtension({ getRules: () => mdRules, onTitleIcon, onFormats: f => { if (f === null && id !== mdSeq) return; opts.onMarkdown?.(f); } }); } };
  const applyLang = lang => {
    const seq = ++langSeq;
    return (LANGS[lang] || LANGS.txt)(ctx).then(ext => {
      if (seq !== langSeq) return;
      const gutterExt = lang === 'md' && mdKit ? mdKit.titleIconGutter(onTitleIcon) : [];
      view.dispatch({ effects: [langC.reconfigure(ext), titleGutterC.reconfigure(gutterExt)] });
    }).catch(() => { if (seq === langSeq) view.dispatch({ effects: [langC.reconfigure([]), titleGutterC.reconfigure([])] }); });
  };
  const ready = applyLang(opts.lang);

  emitCursor(view);
  return {
    view,
    ready,
    setDoc(doc, highlighted = []) {
      // Otro archivo: estado nuevo (su propio deshacer), sin avisar de un cambio.
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: doc }, effects: setHighlighted.of(highlighted), selection: { anchor: 0 }, annotations: programmatic.of(true) });
      view.scrollDOM.scrollTop = 0;
    },
    setLang: lang => applyLang(lang),
    setWrap: on => view.dispatch({ effects: wrapC.reconfigure(on ? EditorView.lineWrapping : []) }),
    getDoc: () => view.state.doc.toString(),
    // Reemplaza todo el texto como una edición de la persona (Ctrl+Z la deshace), conservando el cursor en lo posible.
    replaceAll(text) {
      const head = Math.min(view.state.selection.main.head, text.length);
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: head }, userEvent: 'input.format', scrollIntoView: true });
    },
    // Mandos del editor para la barra de herramientas y la paleta de comandos.
    command(name) {
      const run = { search: openSearchPanel, gotoLine, foldAll, unfoldAll }[name];
      if (!run) return false;
      view.focus();
      return run(view);
    },
    // Barra de Markdown: negrita, títulos, listas, tabla, índice… (false si el archivo no es Markdown o no cambió nada).
    markdown: (name, arg) => (mdKit ? mdKit.runMarkdown(view, name, arg) : false),
    setMdRules: rules => { mdRules = { ...rules }; },
    // Traductor al inglés mientras se escribe: handler = { translateHtml, onBusy, onError } lo enciende; null lo apaga.
    setTranslate: handler => view.dispatch({ effects: translateC.reconfigure(handler ? [liveTranslate({ ...handler, isProgrammatic: tr => !!tr.annotation(programmatic) }), liveTranslateTheme] : []) }),
    // Icono del título (cabecera «---»): ponerlo o quitarlo (id null), y el botón del canal de números para abrir la ventanita.
    setTitleIcon: (id, color, size) => (mdKit ? mdKit.setTitleIcon(view, id, color, size) : false),
    titleIconAnchor: () => view.dom.querySelector('.hce-ti-btn') || view.dom.querySelector('.hce-title-icon'),
    focus: () => view.focus(),
    measure: () => view.requestMeasure(),
    destroy: () => view.destroy(),
  };
}

export const LANGUAGES = Object.keys(LANGS);
