// Editor de código debajo de la bitácora (docs/CODE_EDITOR.md). Anatomía del CodeBlock de shadcn/ui (MIT): cabecera con icono y
// título del archivo, acciones a la derecha (ajustar líneas, descargar, copiar) y contenido con números de línea y líneas
// resaltadas, aquí editable de verdad con CodeMirror 6 (code-editor/editor-core.js, cargado aparte al aparecer en pantalla).
// Varios archivos en pestañas, abrir archivos del equipo, vista amplia, barra de estado y guardado automático en este navegador.
import React from 'react';
import { createPortal } from 'react-dom';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  FileCodeIcon, TextWrapIcon, Download04Icon, Copy01Icon, Tick02Icon, ArrowExpand01Icon, ArrowShrink01Icon, PlusSignIcon, Cancel01Icon,
  Upload04Icon, Search01Icon, PlayIcon, MagicWand01Icon, ViewIcon, SearchReplaceIcon, Navigation01Icon, UnfoldLessIcon, UnfoldMoreIcon,
  Moon02Icon, Sun03Icon, ZoomInAreaIcon, ZoomOutAreaIcon, TerminalIcon, FileZipIcon, CommandIcon, Share08Icon, Delete02Icon,
  Folder01Icon, FolderAddIcon, FileAddIcon, TextBoldIcon, HighlighterIcon, Table01Icon, ListViewIcon,
} from '@hugeicons/core-free-icons';
import { languageOf, modeOf } from './code-editor/languages';
import HfmIcon from './code-editor/HfmIcon';
import GitHubPanel, { GitHubMark } from './code-editor/GitHubPanel';
import CommandPalette from './code-editor/CommandPalette';
import FileTree, { buildTree, FileBadge, FolderIcon } from './code-editor/FileTree';
import CreateMenu, { TEMPLATES } from './code-editor/CreateMenu';
import MarkdownBar, { DEFAULT_RULES, TokenizeRocketIcon } from './code-editor/MarkdownBar';
import { readToken, readRepo } from './code-editor/github';
import { makeZip } from './code-editor/zip';
import { skillFromMarkdown } from './code-editor/skill-export.mjs';
import './code-editor.css';
import MarkdownTracePicker from './code-editor/MarkdownTracePicker';
import DiagramEditorPanel from './code-editor/DiagramEditorPanel';
import {parseDiagram,DIAGRAM_SHAPES} from './code-editor/hfm-diagram.mjs';
import { findMdTraces, legacyTraceMarkdown } from './code-editor/trace-markdown.mjs';
import { normalizeTrace } from './code-editor/trace-model.mjs';
import { saveLocalFile } from './code-editor/local-save.mjs';
import { folderPreference, saveInFolder } from './code-editor/folder-sync.mjs';
import FolderSyncButton from './code-editor/FolderSyncButton';
import TitleIconPicker from './code-editor/TitleIconPicker';
import { registerEditor } from './ai-chat/editor-bridge';
import { recordSkillsEditorUse } from './lib/platform-raas';
import { readFrontMatter, titleIcon, AFRICAN_TREE } from './code-editor/title-icons.mjs';
import { loadTranslator, translateHtml } from './code-editor/translator-engine.js';

import { CORE_VERSION } from './code-editor/core-version.generated.js';
const CORE_URL = `/components/code-editor/bundle-entry.js?v=${CORE_VERSION}`; // huella del núcleo (build-id.mjs): cambia sola en cada versión
const PREFS_KEY = 'hashcodCodeEditorPrefs';
const STORE_KEY = 'hashcodCodeEditor';
const MAX_FILES = 12, MAX_FILE = 512 * 1024, MAX_OPEN = 1024 * 1024, MAX_FOLDERS = 40;
const Icon = ({ icon, size = 14 }) => <HugeiconsIcon icon={icon} size={size} strokeWidth={1.8} aria-hidden="true" />;

// El ejemplo del CodeBlock de shadcn, con sus líneas 6–10 resaltadas.
const SAMPLE = `import { streamText } from "ai"

export async function POST(request: Request) {
  const { messages } = await request.json()

  const result = streamText({
    model: "anthropic/claude-sonnet-4.5",
    system: "You are a helpful assistant. Answer in one short paragraph.",
    messages,
  })

  return result.toUIMessageStreamResponse()
}`;

const baseName = name => String(name).split('/').pop() || 'archivo.txt';
const cleanName = name => String(name).replace(/[\\:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
const uid = () => Math.random().toString(36).slice(2, 10);
// Ruta de carpeta limpia: «src//app/» → «src/app»; sin «.» ni «..».
const cleanDir = value => String(value).replace(/\\/g, '/').split('/').map(cleanName).filter(p => p && p !== '.' && p !== '..').join('/').slice(0, 200);
const readFolders = d => (Array.isArray(d?.folders) ? [...new Set(d.folders.filter(x => typeof x === 'string').map(cleanDir).filter(Boolean))].slice(0, MAX_FOLDERS) : []);

function readStore() {
  try {
    const d = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (d && Array.isArray(d.files) && d.files.length && d.files.every(f => typeof f.name === 'string' && typeof f.doc === 'string')) {
      return { files: d.files.slice(0, MAX_FILES).map(f => ({ id: f.id || uid(), name: f.name, doc: f.doc, highlighted: Array.isArray(f.highlighted) ? f.highlighted.filter(Number.isInteger) : [], trace: normalizeTrace(f.trace) })),
        active: d.active, wrap: Boolean(d.wrap), folders: readFolders(d) };
    }
  } catch { /* sin almacenamiento o datos rotos: se empieza de cero */ }
  const id = uid();
  return { files: [{ id, name: 'app/api/chat/route.ts', doc: SAMPLE, highlighted: [6, 7, 8, 9, 10] }], active: id, wrap: false, folders: [] };
}

let corePromise = null;
export function loadCore() {
  corePromise = corePromise || import(/* @vite-ignore */ CORE_URL).then(m => m.core).catch(e => { corePromise = null; throw e; });
  return corePromise;
}

// Distribuciones QWERTY internas: Español Latinoamérica e Inglés US. No cambia el teclado del sistema.
const en = {"Backquote":["`","~"],"Digit1":["1","!"],"Digit2":["2","@"],"Digit3":["3","#"],"Digit4":["4","$"],"Digit5":["5","%"],"Digit6":["6","^"],"Digit7":["7","&"],"Digit8":["8","*"],"Digit9":["9","("],"Digit0":["0",")"],"Minus":["-","_"],"Equal":["=","+"],"BracketLeft":["[","{"],"BracketRight":["]","}"],"Backslash":["\\","|"],"Semicolon":[";",":"],"Quote":["'","\""],"Comma":[",","<"],"Period":[".",">"],"Slash":["/","?"],"IntlBackslash":["\\","|"]};
const es = {"Backquote":["|","°","¬"],"Digit1":["1","!"],"Digit2":["2","\""],"Digit3":["3","#"],"Digit4":["4","$"],"Digit5":["5","%"],"Digit6":["6","&","¬"],"Digit7":["7","/"],"Digit8":["8","("],"Digit9":["9",")"],"Digit0":["0","="],"Minus":["'","?"],"Equal":["¿","¡"],"BracketLeft":["´","¨"],"BracketRight":["+","*","~"],"Backslash":["}","]","`"],"Semicolon":["ñ","Ñ"],"Quote":["{","[","^"],"Comma":[",",";"],"Period":[".",":"],"Slash":["-","_"],"IntlBackslash":["<",">"]};
function keyboardCharacter(event, layout) {
  const altGraph = Boolean(event.getModifierState?.('AltGraph'));
  if (event.isComposing || event.keyCode === 229 || event.metaKey || (!altGraph && (event.ctrlKey || event.altKey))) return null;
  if (altGraph) {
    if (layout !== 'es') return null;
    if (event.code === 'KeyQ') return '@';
    if (event.code === 'KeyE') return '€';
    return es[event.code]?.[2] ?? null;
  }
  if (/^Key[A-Z]$/.test(event.code)) {
    const upper = Boolean(event.shiftKey) !== Boolean(event.getModifierState?.('CapsLock'));
    return upper ? event.code.slice(3) : event.code.slice(3).toLowerCase();
  }
  if (event.code === 'Space') return ' ';
  if (layout === 'es' && event.code === 'Semicolon') {
    return Boolean(event.shiftKey) !== Boolean(event.getModifierState?.('CapsLock')) ? 'Ñ' : 'ñ';
  }
  return (layout === 'es' ? es : en)[event.code]?.[event.shiftKey ? 1 : 0] ?? null;
}
// The character the system already produced fits this physical key in the chosen layout (any Shift/AltGr state): then it is the
// right one and nothing needs remapping. This covers events whose Shift flag does not match the character they carry (on-screen
// keyboards, remote desktops, automation), which would otherwise be recomputed without Shift (`"` → `'`, `A` → `a`).
function keyAgreesWithLayout(event, layout) {
  const key = event.key;
  if (typeof key !== 'string' || [...key].length !== 1) return false;
  if (/^Key[A-Z]$/.test(event.code)) return key.toUpperCase() === event.code.slice(3);
  if (layout === 'es' && event.code === 'Semicolon') return key === 'ñ' || key === 'Ñ';
  return Boolean((layout === 'es' ? es : en)[event.code]?.includes(key));
}
function accentText(accent, char) {
  const marks = {'´':'\u0301','¨':'\u0308','`':'\u0300','^':'\u0302','~':'\u0303'};
  if (char === ' ' || char === accent) return accent;
  if (/^[aeiouAEIOUnN]$/.test(char)) {
    const combined = (char + marks[accent]).normalize('NFC');
    if (combined.length === 1) return combined;
  }
  return accent + char;
}
function KeyboardLayoutPicker({ value, onChange }) {
  return <label className="hce-kbd-btn" title="Distribución del teclado dentro del editor">
    <svg className="hce-lang-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="M6 9h.1m4 0h.1m4 0h.1m4 0h.1M6 12h.1m4 0h.1m4 0h.1m4 0h.1M7 15.5h10"/></svg>
    <select className="hce-kbd-btn" aria-label="Idioma del teclado" value={value} onChange={e=>onChange(e.target.value)}><option value="es" aria-label="Español Latinoamérica">ES</option><option value="en" aria-label="English US">EN</option></select>
  </label>;
}
function bindKeyboardLayout(view, layout) {
  let pending = '';
  const clear = () => { pending = ''; };
  const down = event => {
    if (event.defaultPrevented || view.state.readOnly) return;
    if (event.isComposing || event.keyCode === 229) { clear(); return; }
    if (pending && event.key === 'Backspace') { clear(); event.preventDefault(); event.stopImmediatePropagation(); return; }
    const char = keyboardCharacter(event, layout);
    if (char === null) {
      if (!['Shift','Alt','AltGraph','Control','Meta','CapsLock'].includes(event.key)) clear();
      return;
    }
    const wasPending = pending;
    const dead = layout === 'es' && ['´','¨','`','^','~'].includes(char) && ['BracketLeft','BracketRight','Backslash','Quote'].includes(event.code);
    if (!wasPending && !dead && (char === event.key || keyAgreesWithLayout(event, layout))) return; // Dejar que CodeMirror procese la entrada nativa y sus extensiones.
    event.preventDefault(); event.stopImmediatePropagation();
    if (dead && !wasPending) { pending = char; return; }
    const insert = wasPending ? accentText(wasPending, char) : char;
    pending = dead && wasPending !== char ? char : '';
    const text = dead && wasPending !== char ? wasPending : insert;
    view.dispatch(view.state.replaceSelection(text), { userEvent: 'input.type', scrollIntoView: true });
  };
  const node = view.contentDOM;
  node.addEventListener('keydown', down, true); node.addEventListener('blur', clear);
  return () => { node.removeEventListener('keydown', down, true); node.removeEventListener('blur', clear); };
}

// The wide view shows each tool's name. When the bar is wider than the window, the names of the secondary tools go first (is-tight),
// then all but «Crear» (is-icons): the whole bar stays in one row and every tool keeps its full name as tooltip and accessible name.
function fitToolbar(el) {
  el.classList.remove('is-tight', 'is-icons');
  const over = () => el.scrollWidth > el.clientWidth + 1;
  if (over()) { el.classList.add('is-tight'); if (over()) el.classList.add('is-icons'); }
}
function watchToolbarFit(el) {
  if (!el || el.__hceFit) return;
  el.__hceFit = true;
  const run = () => fitToolbar(el);
  run();
  if ('ResizeObserver' in window) new ResizeObserver(run).observe(el);
  new MutationObserver(run).observe(el, { childList: true, subtree: true, characterData: true });   // a label changed («Ejecutando…»), a tool came or went
  document.fonts?.ready?.then(run);
}

function readPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    const rules = { ...DEFAULT_RULES };
    if (p.mdRules && typeof p.mdRules === 'object') for (const k of Object.keys(rules)) if (typeof p.mdRules[k] === 'boolean') rules[k] = p.mdRules[k];
    return { dark: Boolean(p.dark), fontSize: Math.min(18, Math.max(11, Number(p.fontSize) || 12.5)), explorer: Boolean(p.explorer),
      collapsed: Array.isArray(p.collapsed) ? p.collapsed.filter(x => typeof x === 'string').slice(0, 200) : [], mdRules: rules, keyboardLayout: p.keyboardLayout === 'es' || p.keyboardLayout === 'en' ? p.keyboardLayout : (/^es\b/i.test(navigator.language) ? 'es' : 'en') };
  } catch { return { dark: false, fontSize: 12.5, explorer: false, collapsed: [], mdRules: { ...DEFAULT_RULES }, keyboardLayout: 'es' }; }
}

function download(value, filename) {
  const url = URL.createObjectURL(value instanceof Blob ? value : new Blob([value], { type: 'text/plain;charset=utf-8' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

// Explorador + código. Si no hay ancho para los dos lado a lado (la tarjeta de la página de comienzo es angosta, o el móvil), el
// explorador va encima: se mide el ancho real, no el de la ventana.
function Main({ children }) {
  const ref = React.useRef(null), [narrow, setNarrow] = React.useState(false);
  React.useLayoutEffect(() => {
    const el = ref.current; if (!el) return undefined;
    const check = () => setNarrow(el.clientWidth < 600);
    check();
    if (!('ResizeObserver' in window)) return undefined;
    const ro = new ResizeObserver(check); ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return <div ref={ref} className={`hce-main${narrow ? ' is-narrow' : ''}`}>{children}</div>;
}

export default function CodeEditor() {
  const initial = React.useMemo(readStore, []);
  const [files, setFiles] = React.useState(initial.files);
  const [active, setActive] = React.useState(initial.files.some(f => f.id === initial.active) ? initial.active : initial.files[0].id);
  const [wrap, setWrap] = React.useState(initial.wrap);
  const [folders, setFolders] = React.useState<string[]>(initial.folders as string[]);
  const [newFolder, setNewFolder] = React.useState(null); // null | {parent} mientras se escribe el nombre de una carpeta nueva
  const [createOpen, setCreateOpen] = React.useState(false);
  const [titleIconAt, setTitleIconAt] = React.useState(null); // botón (o icono) junto al que se abre la ventanita de iconos del título
  const [mdFormats, setMdFormats] = React.useState(null); // formatos donde está el cursor (null: el archivo no es Markdown)
  const [expanded, setExpanded] = React.useState(false);
  // La ventanita de iconos del título se cierra al cambiar de archivo o de vista.
  React.useEffect(() => { setTitleIconAt(null); }, [active, expanded]);
  const [tracePicker, setTracePicker] = React.useState(null);
  const traceAnchor = React.useRef(null);
  const [status, setStatus] = React.useState('idle'); // idle | loading | ready | error
  const [cursor, setCursor] = React.useState({ line: 1, col: 1, sel: 0, lines: 1, cursors: 1 });
  const [copied, setCopied] = React.useState(false);
  const [exportingFormat,setExportingFormat]=React.useState(null);
  const exportInFlight=React.useRef(false);
  const [tokenizing,setTokenizing]=React.useState(false);
  const tokenizingRef=React.useRef(false);
  const [diskSaves, setDiskSaves] = React.useState<any>({});
  const diskHandles = React.useRef(new Map()), diskPending = React.useRef(new Set());
  const [syncFolder,setSyncFolder]=React.useState(null),[syncReady,setSyncReady]=React.useState(false);
  const [syncBusy,setSyncBusy]=React.useState(false),[syncPersistent,setSyncPersistent]=React.useState(true);
  const syncLock=React.useRef(false),syncRef=React.useRef(null),syncReadyRef=React.useRef(false);
  const syncSupported=typeof window!=='undefined'&&typeof window.showDirectoryPicker==='function';
  React.useEffect(()=>{
    let live=true;
    if(!syncSupported){syncReadyRef.current=true;setSyncReady(true);return;}
    folderPreference('get').then(folder=>{if(live&&folder?.kind==='directory'){syncRef.current=folder;setSyncFolder(folder);}}).catch(()=>{if(live)setSyncPersistent(false);}).finally(()=>{if(live){syncReadyRef.current=true;setSyncReady(true);}});
    return()=>{live=false;};
  },[syncSupported]);
  const [saved, setSaved] = React.useState('saved'); // saved | pending | full
  const [toast, setToast] = React.useState(null);
  const [renaming, setRenaming] = React.useState<boolean | string>(false);
  const [prefs, setPrefs] = React.useState(readPrefs);
  const [consoleOpen, setConsoleOpen] = React.useState(false);
  const [consoleLines, setConsoleLines] = React.useState([]);
  const [runState, setRunState] = React.useState(null); // null | {status:'running'} | {status, ms}
  const [mdPreview, setMdPreview] = React.useState(false);
  const [previewHtml, setPreviewHtml] = React.useState('');
  const diagramPreviewSource=React.useRef(null);
  const [diagramPanel,setDiagramPanel]=React.useState(null);
  const diagramAnchor=React.useRef(null),diagramDrag=React.useRef(null),diagramDragUntil=React.useRef(0),diagramSelected=React.useRef(null);
  const [panel, setPanel] = React.useState(null); // null | 'github' | 'gist' | 'palette'
  const [formatting, setFormatting] = React.useState(false);
  const [ghLinked, setGhLinked] = React.useState(() => Boolean(readToken()));
  const card = React.useRef(null), slotInline = React.useRef(null), slotWide = React.useRef(null), host = React.useRef(null);
  const createBtn = React.useRef(null), createBtnWide = React.useRef(null);
  const editor = React.useRef(null), fileInput = React.useRef(null), filesRef = React.useRef(files), activeRef = React.useRef(active), actions = React.useRef<any>({});
  const prefsRef = React.useRef(null);
  filesRef.current = files; activeRef.current = active;
  const file = files.find(f => f.id === active) || files[0];
  const lang = languageOf(file.name);
  const [tokenResult,setTokenResult] = React.useState(null);
  React.useEffect(()=>{
    if(lang.id!=='markdown'||!file.doc||status!=='ready')return undefined;
    let live=true;
    const timer=setTimeout(()=>{
      loadCore().then(core=>core.tools.countDocumentTokens(file.doc)).then(count=>{
        if(live)setTokenResult({id:file.id,doc:file.doc,count});
      }).catch(()=>{if(live)setTokenResult({id:file.id,doc:file.doc,error:true});});
    },120);
    return()=>{live=false;clearTimeout(timer);};
  },[file.id,file.doc,lang.id,status]);
  const tokenCount = !file.doc ? 0 : tokenResult?.id===file.id&&tokenResult.doc===file.doc ? tokenResult.count : undefined;
  const tokenError = Boolean(file.doc&&(status==='error'||(tokenResult?.id===file.id&&tokenResult.doc===file.doc&&tokenResult.error)));

  // El nodo del editor es uno solo: se mueve entre la tarjeta y la vista amplia sin perder el deshacer ni el cursor.
  if (!host.current && typeof document !== 'undefined') { host.current = document.createElement('div'); host.current.className = 'hce-host'; }
  React.useLayoutEffect(() => {
    const slot = expanded ? slotWide.current : slotInline.current;
    if (slot && host.current && host.current.parentNode !== slot) slot.appendChild(host.current);
    editor.current?.measure();
    if (expanded) setTimeout(() => editor.current?.focus(), 30);
  }, [expanded, status, mdPreview]);

  // Guardado automático (medio segundo después de escribir), solo en este navegador.
  React.useEffect(() => {
    setSaved('pending');
    const t = setTimeout(() => {
      try {
        const data = JSON.stringify({ files, active, wrap, folders });
        if (data.length > 4.5 * 1024 * 1024) { setSaved('full'); return; }
        localStorage.setItem(STORE_KEY, data); setSaved('saved');
      } catch { setSaved('full'); }
    }, 450);
    return () => clearTimeout(t);
  }, [files, active, wrap, folders]);

  React.useEffect(() => { if (!toast) return undefined; const t = setTimeout(() => setToast(null), toast.undo ? 6000 : 2600); return () => clearTimeout(t); }, [toast]);

  // Cargar el núcleo cuando la tarjeta aparece en pantalla (o al tocarla).
  const start = React.useCallback(() => {
    if (editor.current || status === 'loading') return;
    setStatus('loading');
    loadCore().then(core => {
      if (editor.current) return;
      const f = filesRef.current.find(x => x.id === activeRef.current) || filesRef.current[0];
      editor.current = core.mount(host.current, {
        doc: f.doc, lang: modeOf(f.name), wrap, highlighted: f.highlighted,
        onChange: doc => { recordSkillsEditorUse(); setFiles(list => list.map(x => (x.id === activeRef.current ? { ...x, doc } : x))); },
        onHighlight: highlighted => setFiles(list => list.map(x => (x.id === activeRef.current ? { ...x, highlighted } : x))),
        onCursor: setCursor,
        onSave: () => actions.current.save(),
        onRun: () => actions.current.run(),
        onPalette: () => actions.current.palette(),
        onFormat: () => actions.current.format(),
        onMarkdown: setMdFormats,
        onTitleIcon: el => setTitleIconAt(cur => (cur === el ? null : el)),
        mdRules: prefsRef.current?.mdRules,
      });
      setStatus('ready');
    }).catch(() => setStatus('error'));
  }, [status, wrap]);
  React.useEffect(() => {
    const node = card.current;
    if (!node || editor.current) return undefined;
    if (!('IntersectionObserver' in window)) { start(); return undefined; }
    const io = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) { io.disconnect(); start(); } }, { rootMargin: '300px' });
    io.observe(node);
    return () => io.disconnect();
  }, [start]);
  React.useEffect(() => () => { editor.current?.destroy(); editor.current = null; }, []);

  const switchTo = id => {
    setTracePicker(null);
    const f = files.find(x => x.id === id); if (!f || id === active) return;
    activeRef.current = id; setActive(id); setRenaming(false);
    if (editor.current) { editor.current.setDoc(f.doc, f.highlighted); editor.current.setLang(modeOf(f.name)); }
  };
  // Agrega uno o varios archivos y abre el primero.
  const addFiles = (list, focus = true) => {
    if (files.length + list.length > MAX_FILES) {
      setToast({ text: `Máximo ${MAX_FILES} archivos abiertos: ${list.length > 1 ? `esto crea ${list.length}, ` : ''}cierra ${files.length + list.length - MAX_FILES === 1 ? 'uno' : files.length + list.length - MAX_FILES} antes.` });
      return null;
    }
    setTracePicker(null);
    const made = list.map(x => ({ id: uid(), name: x.name, doc: x.doc || '', highlighted: [] })), f = made[0];
    setFiles(l => [...l, ...made]); activeRef.current = f.id; setActive(f.id); setRenaming(false);
    if (editor.current) { editor.current.setDoc(f.doc, []); editor.current.setLang(modeOf(f.name)); if (focus) setTimeout(() => editor.current?.focus(), 0); }
    return f;
  };
  const addFile = (name, doc = '', focus = true) => addFiles([{ name, doc }], focus);
  // Chat de IA (ai-chat/): el agente trabaja con estos mismos archivos. Leer da el texto actual (también lo no guardado del archivo
  // abierto); escribir pasa por el estado del editor (con su deshacer si es el archivo abierto) y por su guardado de siempre.
  const docOf = f => (f.id === activeRef.current && editor.current ? editor.current.getDoc() : f.doc);
  const aiWriteRef = React.useRef(null);
  aiWriteRef.current = (rawName, content) => {
    const name = cleanDir(rawName);
    if (!name) throw new Error('El nombre del archivo no es válido.');
    if (content.length > MAX_FILE) throw new Error('El archivo pasa de 512 KB.');
    const f = filesRef.current.find(x => x.name === name);
    if (!f) {
      if (filesRef.current.length >= MAX_FILES) throw new Error(`El editor ya tiene ${MAX_FILES} archivos abiertos: cierra uno para crear otro.`);
      addFile(name, content, false);
      return 'created';
    }
    if (f.id === activeRef.current && editor.current) editor.current.replaceAll(content);
    else setFiles(list => list.map(x => (x.id === f.id ? { ...x, doc: content } : x)));
    return 'updated';
  };
  React.useEffect(() => registerEditor({
    list: () => filesRef.current.map(f => ({ name: f.name, lines: docOf(f).split('\n').length, active: f.id === activeRef.current })),
    read: name => { const f = filesRef.current.find(x => x.name === name); if (!f) throw new Error(`No existe «${name}».`); return docOf(f); },
    write: (name, content) => aiWriteRef.current(name, content),
  }), []); // eslint-disable-line react-hooks/exhaustive-deps
  // Un nombre que no choque con los abiertos: «README.md» → «README-2.md», «.gitignore» → «.gitignore-2».
  const freeName = (name, taken = files.map(f => f.name)) => {
    if (!taken.includes(name)) return name;
    const slash = name.lastIndexOf('/'), dir = name.slice(0, slash + 1), base = name.slice(slash + 1);
    const dot = base.lastIndexOf('.') > 0 ? base.lastIndexOf('.') : base.length, stem = base.slice(0, dot), ext = base.slice(dot);
    let n = 2; while (taken.includes(`${dir}${stem}-${n}${ext}`)) n++;
    return `${dir}${stem}-${n}${ext}`;
  };
  const newFile = (dir = '') => {
    const ext = lang.id === 'dockerfile' ? 'txt' : lang.ext || 'txt', pre = dir ? `${dir}/` : '';
    let n = 1; while (files.some(f => f.name === `${pre}sin-titulo-${n}.${ext}`)) n++;
    // El foco va al nombre (para escribirlo ya); Enter lo confirma y el editor toma el foco.
    if (!addFile(`${pre}sin-titulo-${n}.${ext}`, '', false)) return;
    setRenaming(true);
    if (dir) expandTo(dir);
  };
  const closeFile = id => {
    const idx = files.findIndex(f => f.id === id), closed = files[idx];
    if (!closed) return;
    if (diskPending.current.has(id)) { setToast({text:'Espera a que termine el guardado del archivo.'}); return; }
    diskHandles.current.delete(id);
    setDiskSaves(prev => {const next={...prev};delete next[id];return next;});
    const rest = files.filter(f => f.id !== id);
    const list = rest.length ? rest : [{ id: uid(), name: 'sin-titulo-1.txt', doc: '', highlighted: [] }];
    setFiles(list);
    if (id === active) {
      setRenaming(false);
      setTracePicker(null);
      const next = list[Math.min(idx, list.length - 1)];
      activeRef.current = next.id; setActive(next.id);
      if (editor.current) { editor.current.setDoc(next.doc, next.highlighted); editor.current.setLang(modeOf(next.name)); }
    }
    if (closed.doc.trim() || closed.trace?.length) setToast({ text: `Cerraste «${baseName(closed.name)}».`, undo: closed, at: idx });
  };
  const undoClose = () => {
    const { undo, at } = toast; setToast(null);
    setFiles(list => { const l = list.filter(f => !(f.doc === '' && /^sin-titulo-1\.txt$/.test(f.name) && list.length === 1)); l.splice(Math.min(at, l.length), 0, undo); return l; });
    activeRef.current = undo.id; setActive(undo.id);
    if (editor.current) { editor.current.setDoc(undo.doc, undo.highlighted); editor.current.setLang(modeOf(undo.name)); }
  };
  const rename = (value, prefix = '') => {
    const leaf = cleanName(value);
    const name = leaf ? prefix + leaf : '';
    setRenaming(false);
    if (!name || name === file.name) return;
    if (files.some(f => f.id !== active && f.name === name)) { setToast({ text: 'Ya existe un archivo con ese nombre.' }); return; }
    setFiles(list => list.map(f => (f.id === active ? { ...f, name } : f)));
    editor.current?.setLang(modeOf(name));
  };
  const renameTab = value => {
    const leaf = cleanName(value);
    if (!leaf || leaf === '.' || leaf === '..' || leaf.includes('/')) {
      setRenaming(false);
      setToast({ text: 'Escribe un nombre de archivo válido, sin rutas.' });
      return;
    }
    const dir = file.name.slice(0, file.name.lastIndexOf('/') + 1);
    rename(leaf, dir);
  };

  const chooseSyncFolder=async()=>{
    if(!syncSupported||!syncReadyRef.current||syncLock.current||diskPending.current.size)return;
    syncLock.current=true;setSyncBusy(true);
    try{
      const folder=await window.showDirectoryPicker({mode:'readwrite',id:'hashcod-editor-save-folder'});
      if(folder?.kind!=='directory')throw Error('Invalid directory');
      syncRef.current=folder;setSyncFolder(folder);diskHandles.current.clear();setDiskSaves({});
      try{await folderPreference('put',folder);setSyncPersistent(true);}catch{setSyncPersistent(false);}
      setToast({text:'Carpeta vinculada: '+folder.name});
    }catch(e){if(e?.name!=='AbortError')setToast({text:'No se pudo vincular la carpeta. Revisa los permisos.'});}
    finally{syncLock.current=false;setSyncBusy(false);}
  };
  const unlinkSyncFolder=async()=>{
    if(syncLock.current||diskPending.current.size)return;
    syncLock.current=true;setSyncBusy(true);
    try{
      await folderPreference('delete');
      syncRef.current=null;setSyncFolder(null);setSyncPersistent(true);diskHandles.current.clear();setDiskSaves({});
      setToast({text:'Carpeta desvinculada. Los archivos siguen en tu equipo.'});
    }catch{setToast({text:'No se pudo desvincular la carpeta. Inténtalo de nuevo.'});}
    finally{syncLock.current=false;setSyncBusy(false);}
  };
  const saveToComputer = async id => {
    if(syncLock.current||diskPending.current.has(id))return;
    if(!syncReadyRef.current){setToast({text:'Recuperando la carpeta local. Intenta guardar de nuevo.'});return;}
    const folder=syncRef.current;
    if(folder&&diskPending.current.size){setToast({text:'Hay otro guardado en curso.'});return;}
    const f=filesRef.current.find(x=>x.id===id);
    if(!f)return;
    if(f.trace?.length){setToast({text:'Convierte los bloques Trace antiguos al Markdown con el lápiz antes de guardar.'});return;}
    const name=baseName(f.name),doc=id===activeRef.current?(editor.current?.getDoc()??f.doc):f.doc;
    diskPending.current.add(id);setDiskSaves(prev=>({...prev,[id]:{...prev[id],busy:true}}));
    try{
      const result=folder?await saveInFolder({directory:folder,name:f.name,doc}):await saveLocalFile({name,doc,previous:diskHandles.current.get(id),picker:typeof window.showSaveFilePicker==='function'?window.showSaveFilePicker.bind(window):null,download});
      if(result.status==='saved'){
        if(!folder)diskHandles.current.set(id,result);setDiskSaves(prev=>({...prev,[id]:{busy:false,name:f.name,doc}}));
        setToast({text:folder?'Sincronizado: '+folder.name+'/'+f.name:'Guardado en tu computador: '+result.handle.name});
      }else if(result.status==='permission-denied'){setToast({text:'Autoriza la carpeta para guardar. No se creó otra copia.'});
      }else if(result.status==='download')setToast({text:'Descarga iniciada: '+name+'. Revisa tus descargas.'});
    }catch(e){setToast({text:'No se pudo guardar el archivo. Revisa los permisos y vuelve a intentarlo.'});}
    finally{diskPending.current.delete(id);setDiskSaves(prev=>({...prev,[id]:{...prev[id],busy:false}}));}
  };
  const toggleWrap = () => { const next = !wrap; setWrap(next); editor.current?.setWrap(next); };
  const copy = async () => {
    try { await navigator.clipboard.writeText(editor.current?.getDoc() ?? file.doc); setCopied(true); setTimeout(() => setCopied(false), 1800); }
    catch { setToast({ text: 'Tu navegador no dejó copiar: selecciona el texto y usa Ctrl+C.' }); }
  };
  const tokenizeCurrent = () => {
    if(tokenizingRef.current)return;
    const current=filesRef.current.find(f=>f.id===activeRef.current);
    if(!current)return;
    if(current.trace?.length){setToast({text:'Convierte primero los bloques Trace antiguos a Markdown.'});return;}
    const source=editor.current?.getDoc()??current.doc;
    const snapshot=new File([source],baseName(current.name),{type:'text/plain;charset=utf-8'});
    tokenizingRef.current=true;setTokenizing(true);
    const detail: { file: File; tokenize: boolean; accepted: boolean; done: () => void; reason?: string }={file:snapshot,tokenize:true,accepted:false,done:()=>{tokenizingRef.current=false;setTokenizing(false);}};
    window.dispatchEvent(new CustomEvent('hashcod:files-upload',{detail}));
    if(!detail.accepted){detail.done();setToast({text:detail.reason||'Tokenización requiere Files y una cuenta con acceso Premium+. Abre la plataforma con tu cuenta.'});return;}
    setExpanded(false);
  };
  const qrSnapshot = () => {
    const current=filesRef.current.find(f=>f.id===activeRef.current);
    if(!current||!(/\.(md|markdown)$/i.test(current.name)))return null;
    if(current.trace?.length){setToast({text:'Convierte primero los bloques Trace antiguos a Markdown.'});return null;}
    const doc=editor.current?.getDoc()??current.doc;
    if(new Blob([doc]).size>262144){setToast({text:'El QR admite documentos de hasta 256 KiB.'});return null;}
    return {name:baseName(current.name),doc,dark:prefs.dark};
  };
  const sendMarkdown = () => {
    const current=filesRef.current.find(f=>f.id===activeRef.current);
    if(!current||!(/\.(md|markdown)$/i.test(current.name)))return;
    if(current.trace?.length){setToast({text:'Convierte primero los bloques Trace antiguos a Markdown.'});return;}
    const snapshot=new File([editor.current?.getDoc()??current.doc],baseName(current.name),{type:'text/markdown'});
    const detail: { markdownOnly: boolean; file: File; accepted: boolean; reason?: string }={markdownOnly:true,file:snapshot,accepted:false};
    window.dispatchEvent(new CustomEvent('hashcod:send-open',{detail}));
    if(!detail.accepted){setToast({text:detail.reason||'Enviar Markdown requiere acceso a Toolbook.'});return;}
    setExpanded(false);
  };
  const exportVisual = async format => {
    if(exportInFlight.current)return;
    const current=filesRef.current.find(f=>f.id===activeRef.current);
    if(!current||!(/\.(md|markdown)$/i.test(current.name)))return;
    if(current.trace?.length){setToast({text:'Convierte primero los bloques Trace antiguos a Markdown.'});return;}
    const snapshot={doc:editor.current?.getDoc()??current.doc,name:baseName(current.name),dark:prefs.dark};
    exportInFlight.current=true;setExportingFormat(format);
    try{
      const core=await loadCore();
      const result=await (format==='json'?core.tools.exportMarkdownJson(snapshot):format==='html'?core.tools.exportMarkdownHtml(snapshot):format==='png'?core.tools.exportMarkdownPng(snapshot):core.tools.exportMarkdownPdf(snapshot));
      download(result.blob,result.filename);
      setToast({text:format==='json'?'JSON preparado: '+result.filename:format==='html'?'HTML preparado: '+result.filename:format==='png'?'PNG preparado: '+result.filename+' · '+result.width+' × '+result.height+' px':'PDF preparado: '+result.filename+' · '+result.pages+' pág.'});
    }catch(error){setToast({text:error?.message||'No se pudo generar el '+format.toUpperCase()+'.'});}
    finally{exportInFlight.current=false;setExportingFormat(null);}
  };
  const openLocal = async e => {
    const list = [...(e.target.files || [])]; e.target.value = '';
    for (const f of list) {
      if (f.size > MAX_OPEN) { setToast({ text: `«${f.name}» pesa más de 1 MB: ábrelo en Files.` }); continue; }
      const text = await f.text();
      if (/\u0000/.test(text.slice(0, 4096))) { setToast({ text: `«${f.name}» no es un archivo de texto.` }); continue; }
      addFile(cleanName(f.name) || 'archivo.txt', text.slice(0, MAX_FILE));
    }
  };

  // ── Carpetas y explorador de archivos ───────────────────────────────────────────────────────────────────────────────────────────
  const tree = React.useMemo(() => buildTree(files, folders), [files, folders]);
  // Solo se borran carpetas creadas aquí y vacías (sin archivos ni subcarpetas): nunca se pierde un archivo por borrar una carpeta.
  const emptyFolders = React.useMemo(() => new Set(folders.filter(d => !files.some(f => f.name.startsWith(`${d}/`)) && !folders.some(o => o.startsWith(`${d}/`)))), [files, folders]);
  const collapsed = React.useMemo(() => new Set(prefs.collapsed), [prefs.collapsed]);
  const toggleFolder = path => setPrefs(p => ({ ...p, collapsed: p.collapsed.includes(path) ? p.collapsed.filter(x => x !== path) : [...p.collapsed, path].slice(-200) }));
  function expandTo(path) { setPrefs(p => ({ ...p, collapsed: p.collapsed.filter(x => !(path === x || path.startsWith(`${x}/`))) })); }
  const setExplorer = open => setPrefs(p => ({ ...p, explorer: typeof open === 'function' ? open(p.explorer) : open }));
  const collapseAll = () => setPrefs(p => ({ ...p, collapsed: [...new Set([...folders, ...files.flatMap(f => f.name.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/')))])] }));
  const dirExists = path => folders.includes(path) || files.some(f => f.name.startsWith(`${path}/`));
  const createFolder = value => {
    const path = cleanDir(value);
    if (!path) { setToast({ text: 'Escribe el nombre de la carpeta.' }); return false; }
    if (files.some(f => f.name === path)) { setToast({ text: `Ya hay un archivo «${path}»: elige otro nombre.` }); return false; }
    if (dirExists(path)) { setToast({ text: `La carpeta «${path}» ya existe.` }); expandTo(path); return false; }
    // También sus carpetas de arriba (src/app crea src): así quedan aunque luego se borre la de abajo.
    const parts = path.split('/'), add = parts.map((_, i) => parts.slice(0, i + 1).join('/')).filter(d => !folders.includes(d));
    if (folders.length + add.length > MAX_FOLDERS) { setToast({ text: `Máximo ${MAX_FOLDERS} carpetas.` }); return false; }
    setFolders(l => [...l, ...add]); expandTo(path); setExplorer(true);
    setToast({ text: `Carpeta «${path}» creada.` });
    return true;
  };
  const deleteFolder = path => {
    if (!emptyFolders.has(path)) return;
    setFolders(l => l.filter(d => d !== path)); setPrefs(p => ({ ...p, collapsed: p.collapsed.filter(x => x !== path) }));
    setToast({ text: `Carpeta «${path}» borrada.` });
  };
  const startNewFolder = (parent = '') => { setExplorer(true); setNewFolder({ parent }); };
  const fromTemplate = id => {
    const t = TEMPLATES.find(x => x.id === id); if (!t) return;
    let dir = '';
    if (t.folder) { dir = t.folder; let n = 2; while (dirExists(dir) || files.some(f => f.name === dir)) dir = `${t.folder}-${n++}`; }
    const taken = files.map(f => f.name), list = t.files.map(f => { const name = freeName(dir ? `${dir}/${f.name}` : f.name, taken); taken.push(name); return { name, doc: f.doc }; });
    if (!addFiles(list)) return;
    if (dir) { setFolders(l => (l.includes(dir) || l.length >= MAX_FOLDERS ? l : [...l, dir])); expandTo(dir); setExplorer(true); }
    setToast({ text: list.length > 1 ? `${t.label}: ${list.length} archivos en «${dir}».` : `Creado «${list[0].name}».` });
  };
  // Las rutas del árbol para subir o comprimir: las carpetas vacías también (GitHub no guarda carpetas vacías: llevan un .gitkeep).
  const emptyList = [...emptyFolders];

  // ── Herramientas del IDE ────────────────────────────────────────────────────────────────────────────────────────────────────────
  React.useEffect(() => { try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* sin almacenamiento */ } }, [prefs]);
  prefsRef.current = prefs;
  React.useEffect(() => { editor.current?.setMdRules(prefs.mdRules); }, [prefs.mdRules, status]);
  // «Traducir al inglés mientras escribes»: off | loading (descargando el motor y el modelo) | on. Se apaga al recargar.
  const [translate, setTranslate] = React.useState('off');
  const [translating, setTranslating] = React.useState(false);
  const translateErrors = React.useRef(0);
  const toggleTranslate = () => {
    if (translate !== 'off') { setTranslate('off'); setToast({ text: 'Traductor apagado: lo que escribas se queda en español.' }); return; }
    setTranslate('loading');
    setToast({ text: 'Preparando el traductor (unos 22 MB, solo la primera vez)…' });
    loadTranslator().then(() => {
      translateErrors.current = 0;
      setTranslate(v => (v === 'loading' ? 'on' : v));
      setToast({ text: 'Traductor listo: cada línea que termines pasa al inglés (también al acabar la frase y parar). Alt+Enter traduce ya la línea o la selección; Ctrl+Z la devuelve al español.' });
    }, err => {
      setTranslate('off');
      setToast({ text: `No se pudo preparar el traductor: ${err?.message || 'error desconocido'}. Revisa tu conexión e inténtalo de nuevo.` });
    });
  };
  React.useEffect(() => {
    const on = translate === 'on' && lang.id === 'markdown' && status === 'ready';
    editor.current?.setTranslate?.(on ? {
      translateHtml,
      onBusy: setTranslating,
      onError: err => { if (++translateErrors.current === 1) setToast({ text: `Una línea no se pudo traducir: ${err?.message || 'error del motor'}. Se quedó en español.` }); },
    } : null);
    if (!on) setTranslating(false);
  }, [translate, lang.id, status, file.id]);
  React.useEffect(() => {
    if (status !== 'ready' || !editor.current?.view) return undefined;
    return bindKeyboardLayout(editor.current.view, prefs.keyboardLayout);
  }, [prefs.keyboardLayout, status]);
  // Barra de Markdown: los mandos los hace el núcleo sobre la selección del editor.
  const mdCmd = (name, arg?) => {
    if (!editor.current) { start(); setToast({ text: 'El editor se está cargando: inténtalo en un momento.' }); return; }
    const ok = editor.current.markdown(name, arg);
    if(name==='diagram-block'){if(ok){if(!expanded)setMdPreview(false);}else setToast({text:'Inserta el diagrama fuera de un bloque de código.'});}
    if(name==='repo-card'){if(ok){if(!expanded)setMdPreview(false);}else setToast({text:'Inserta el repositorio fuera de un bloque de código.'});}
    if(name==='python-block'||name==='java-block'||name==='c-block'){
      if(ok){if(!expanded)setMdPreview(false);}
      else setToast({text:'Selecciona una línea fuera de un bloque de código para insertar '+(name==='c-block'?'C':name==='java-block'?'Java':'Python')+'.'});
    }
    if (!ok && name === 'toc') setToast({ text: 'Para el índice, primero agrega títulos (# Título).' });
  };
  const insertTrace = () => {
    if (lang.id !== 'markdown') { setToast({text:'Trace se inserta en archivos Markdown (.md).'}); return; }
    if (!editor.current) { start(); setToast({text:'El editor está cargando; vuelve a pulsar el lápiz.'}); return; }
    const legacy = file.trace || [];
    const fresh = {id:'trace-'+uid(),title:'Nuevo bloque Trace',language:'typescript',code:'// Escribe tu código aquí'};
    const ok = editor.current.markdown('trace',legacy.length?{text:legacyTraceMarkdown(legacy)}:fresh);
    if (!ok) { setToast({text:'Selecciona una línea fuera de un bloque de código o espera a que cargue Markdown.'}); return; }
    if (legacy.length) setFiles(list=>list.map(f=>f.id===file.id?{...f,trace:[]}:f));
    if (!expanded) setMdPreview(false);
  };
  const closeTracePicker = focus => {setTracePicker(null);if(focus)traceAnchor.current?.focus();};
  const saveTracePicker = patch => {
    if (!tracePicker || tracePicker.fileId!==file.id) return;
    const ok = editor.current?.markdown('traceUpdate',{id:tracePicker.block.id,patch});
    setTracePicker(null);
    if (!ok) setToast({text:'El bloque cambió o su identificador está duplicado. Revisa el Markdown.'});
  };
  React.useEffect(()=>{setTracePicker(null);},[active,expanded,mdPreview]);
  // Vista previa: los enlaces del índice bajan a su título dentro de la vista; las casillas de tarea se marcan de verdad en el texto.
  const onPreviewInput = e => {
    const select=e.target.closest('select.hce-diagram-style-select[data-hfm-diagram-source]');
    if(!select||!e.currentTarget.contains(select))return;
    const {hfmDiagramSource:source,hfmDiagramIndex:index,hfmDiagramTotal:total,hfmDiagramCurrent:current}=select.dataset;
    const style=select.value;
    if(style===current)return;
    const snapshot=diagramPreviewSource.current;
    if(!snapshot||snapshot.id!==activeRef.current||snapshot.doc!==editor.current?.getDoc()){select.value=current;return;}
    const ok=editor.current?.markdown('diagramStyle',{source,index:Number(index),total:Number(total),style});
    if(!ok){select.value=current;setToast({text:'No se pudo localizar el bloque de diagrama. Reabre la vista previa o cambia style en la fuente.'});}
  };
  const diagramContext = target => {
    const fig=target.closest('figure.hce-diagram'),select=fig?.querySelector('select.hce-diagram-style-select[data-hfm-diagram-source]');
    const snap=diagramPreviewSource.current;
    if(!select||!snap||snap.id!==activeRef.current||snap.doc!==editor.current?.getDoc())return null;
    return {source:select.dataset.hfmDiagramSource,index:Number(select.dataset.hfmDiagramIndex),total:Number(select.dataset.hfmDiagramTotal),fileId:snap.id,doc:snap.doc};
  };
  const commitDiagram = (ctx,op) => {
    if(!ctx||ctx.fileId!==activeRef.current||ctx.doc!==editor.current?.getDoc())return false;
    const {source,index,total}=ctx;
    const ok=editor.current?.markdown('diagramVisual',{source,index,total,op});
    if(ok)setDiagramPanel(null);
    return Boolean(ok);
  };
  const closeDiagram = focus => {setDiagramPanel(null);if(focus&&diagramAnchor.current?.isConnected)diagramAnchor.current.focus();};
  const openDiagram = (target: any,action: any,nodeId?: any) => {
    const ctx=diagramContext(target);
    if(!ctx){setToast({text:'Actualiza la vista previa antes de editar el diagrama.'});return;}
    const shape=DIAGRAM_SHAPES.includes(action)?action:null;
    const selected=diagramSelected.current;
    if(nodeId)diagramSelected.current={source:ctx.source,index:ctx.index,fileId:ctx.fileId,nodeId};
    else if(selected?.source===ctx.source&&selected.index===ctx.index&&selected.fileId===ctx.fileId)nodeId=selected.nodeId;
    try{diagramAnchor.current=target;setDiagramPanel({...ctx,graph:parseDiagram(ctx.source),action:shape?'add':action,shape,nodeId});}
    catch(error){setToast({text:error.message});}
  };
  const svgPoint=(svg,e)=>{const matrix=svg.getScreenCTM();if(!matrix)return null;const p=svg.createSVGPoint();p.x=e.clientX;p.y=e.clientY;return p.matrixTransform(matrix.inverse());};
  const onDiagramDown=e=>{
    const node=e.target.closest('[data-hfm-node]');
    if(!node||e.button!==0||!e.isPrimary||!node.ownerSVGElement)return;
    const ctx=diagramContext(node),p=svgPoint(node.ownerSVGElement,e);if(!ctx||!p)return;
    diagramSelected.current={source:ctx.source,index:ctx.index,fileId:ctx.fileId,nodeId:node.dataset.hfmNode};
    diagramDrag.current={node,svg:node.ownerSVGElement,ctx,id:node.dataset.hfmNode,x:Number(node.dataset.nodeX),y:Number(node.dataset.nodeY),p,dx:0,dy:0,pointer:e.pointerId,moved:false};
    node.setPointerCapture(e.pointerId);
  };
  const onDiagramMove=e=>{
    const d=diagramDrag.current;if(!d||d.pointer!==e.pointerId)return;
    const p=svgPoint(d.svg,e);if(!p)return;
    d.dx=p.x-d.p.x;d.dy=p.y-d.p.y;
    if(Math.hypot(d.dx,d.dy)>5)d.moved=true;
    if(d.moved){d.node.setAttribute('transform','translate('+d.dx+' '+d.dy+')');d.node.classList.add('is-dragging');}
  };
  const finishDiagramDrag=(e,cancel=false)=>{
    const d=diagramDrag.current;if(!d||d.pointer!==e.pointerId)return;
    diagramDrag.current=null;d.node.removeAttribute('transform');d.node.classList.remove('is-dragging');
    if(d.node.hasPointerCapture(e.pointerId))d.node.releasePointerCapture(e.pointerId);
    if(d.moved){diagramDragUntil.current=performance.now()+500;
      if(!cancel)try{if(!commitDiagram(d.ctx,{action:'move',id:d.id,x:d.x+d.dx-32,y:d.y+d.dy-32}))setToast({text:'El documento cambió. Intenta mover la figura de nuevo.'});}catch(error){setToast({text:error.message});}
    }
  };
  const onDiagramKey=e=>{
    const node=e.target.closest('[data-hfm-node]');if(!node)return;
    if(e.key==='Enter'||e.key===' '){e.preventDefault();openDiagram(node,'edit',node.dataset.hfmNode);}
    else if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)){
      e.preventDefault();const ctx=diagramContext(node),step=e.shiftKey?40:10;
      try{commitDiagram(ctx,{action:'move',id:node.dataset.hfmNode,x:Number(node.dataset.nodeX)-32+(e.key==='ArrowLeft'?-step:e.key==='ArrowRight'?step:0),y:Number(node.dataset.nodeY)-32+(e.key==='ArrowUp'?-step:e.key==='ArrowDown'?step:0)});}catch(error){setToast({text:error.message});}
    }
  };
  const onPreviewClick = e => {
    const tool=e.target.closest('button[data-hfm-diagram-action]');
    if(tool){e.preventDefault();openDiagram(tool,tool.dataset.hfmDiagramAction);return;}
    const diagramNode=e.target.closest('[data-hfm-node]');
    if(diagramNode){if(performance.now()>=diagramDragUntil.current)openDiagram(diagramNode,'edit',diagramNode.dataset.hfmNode);return;}
    const trace = e.target.closest('button[data-trace-action][data-trace-id]');
    if(trace){
      e.preventDefault();
      const matches=findMdTraces(editor.current?.getDoc() ?? file.doc).filter(t=>t.block.id===trace.dataset.traceId);
      if(matches.length!==1){setToast({text:'No se encontró un bloque Trace único en el Markdown.'});return;}
      const b=matches[0].block, action=trace.dataset.traceAction;
      if(action==='toggle'){editor.current?.markdown('traceUpdate',{id:b.id,patch:{open:!b.open}});return;}
      if(action==='icon'||action==='edit'){
        // The preview redraws its buttons right after this click: the window follows the redrawn button (same block and action),
        // or stays where the click was.
        const root=trace.getRootNode(), sel=`button[data-trace-action="${CSS.escape(action)}"][data-trace-id="${CSS.escape(b.id)}"]`, at=trace.getBoundingClientRect();
        const live=()=>trace.isConnected?trace:root.querySelector?.(sel);
        traceAnchor.current={isConnected:true,getBoundingClientRect:()=>live()?.getBoundingClientRect()??at,focus:()=>live()?.focus()};
        setTracePicker({mode:action,block:b,fileId:file.id});return;
      }
    }
    const box = e.target.closest('input.hce-md-task');
    if (box) { e.preventDefault(); if (editor.current) editor.current.markdown('toggleTask', Number(box.dataset.task)); return; }
    const a = e.target.closest('a[href^="#"]');
    if (!a) return;
    e.preventDefault();
    const id = `hce-md-${decodeURIComponent(a.getAttribute('href').slice(1))}`;
    [...e.currentTarget.querySelectorAll('[id]')].find(h => h.id === id)?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  const docNow = () => editor.current?.getDoc() ?? file.doc;
  const needCore = async () => { if (!editor.current) start(); return loadCore(); };
  const runCode = async () => {
    if (lang.id !== 'javascript') { setToast({ text: 'Ejecutar funciona con JavaScript (.js): abre o renombra un archivo con extensión .js.' }); return; }
    if (runState?.status === 'running') return;
    setConsoleOpen(true); setConsoleLines([]); setRunState({ status: 'running' });
    const core = await needCore();
    const res = await core.tools.runJavaScript(docNow(), { timeoutMs: 5000, onLine: l => setConsoleLines(x => [...x, l].slice(-500)) });
    setRunState({ status: res.status, ms: res.ms });
  };
  const formatNow = async () => {
    if (formatting) return;
    setFormatting(true);
    try {
      const core = await needCore();
      const before = docNow(), after = await core.tools.formatCode(before, lang.id, file.name);
      if (after === before) setToast({ text: 'Ya estaba bien formateado.' });
      else { editor.current?.replaceAll(after); setToast({ text: 'Formateado con Prettier. Ctrl+Z lo deshace.' }); }
    } catch (e) { setToast({ text: e.message || 'No se pudo formatear.' }); }
    finally { setFormatting(false); }
  };
  const togglePreview = () => {
    if (!mdPreview && lang.id !== 'markdown') { setToast({ text: 'La vista previa es para Markdown (.md): abre o renombra un archivo con extensión .md.' }); return; }
    setMdPreview(v => !v);
  };
  React.useEffect(() => {
    if (!mdPreview || lang.id !== 'markdown') return undefined;
    let live = true;
    diagramPreviewSource.current=null;
    const t = setTimeout(() => { needCore().then(core => core.tools.renderMarkdown(file.doc)).then(html => { if (live) {diagramPreviewSource.current={id:file.id,doc:file.doc};setPreviewHtml(html);} }).catch(() => {}); }, 200);
    return () => { live = false; clearTimeout(t); };
  }, [mdPreview, file.id, file.doc, lang.id]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => { if (mdPreview && lang.id !== 'markdown') setMdPreview(false); }, [lang.id, mdPreview]);
  React.useEffect(()=>{setDiagramPanel(null);diagramSelected.current=null;},[file.id,mdPreview]);
  // «Exportar como skill (ZIP)»: el .md abierto como <nombre>/SKILL.md (formato abierto de Agent Skills; code-editor/skill-export.mjs).
  const exportSkill = () => {
    const r = skillFromMarkdown(docNow(), file.name);
    if (!r.ok) { setToast({ text: `No se pudo exportar la skill: ${r.error}` }); return; }
    download(makeZip([{ name: r.path, doc: r.skillMd }]), `${r.name}.zip`);
    setToast({ text: `Skill «${r.name}» lista en ${r.name}.zip: descomprímela en .claude/skills/ (Claude Code) o en .vetta/skills/ de tu proyecto (Open Vetta).${r.warnings.length ? ` ${r.warnings.join(' ')}` : ''}` });
  };
  const zipAll = () => {
    const name = (readRepo()?.full_name.split('/')[1] || files.map(f => f.name.split('/')[0]).find(d => d && !d.includes('.')) || 'hashcod-proyecto') + '.zip';
    download(makeZip(files.map(f => (f.id === active ? { ...f, doc: docNow() } : f)), new Date(), emptyList), name);
    const nf = emptyList.length ? ` y ${emptyList.length} ${emptyList.length === 1 ? 'carpeta vacía' : 'carpetas vacías'}` : '';
    setToast({ text: `${files.length} ${files.length === 1 ? 'archivo' : 'archivos'}${nf} en ${name}.` });
  };
  const zoom = d => setPrefs(p => ({ ...p, fontSize: Math.min(18, Math.max(11, Math.round((p.fontSize + d) * 2) / 2)) }));
  const cmd = name => { if (!editor.current) { start(); setToast({ text: 'El editor se está cargando: inténtalo en un momento.' }); return; } editor.current.command(name); };
  const openGithub = tab => setPanel(tab === 'gist' ? 'gist' : 'github');
  actions.current = { run: runCode, palette: () => setPanel('palette'), format: formatNow, save: () => !syncReadyRef.current||syncRef.current ? saveToComputer(activeRef.current) : setToast({text:'Guardado en este navegador.'}) };
  const createItems = [
    { id: 'file', group: 'Nuevo', label: 'Archivo nuevo', hint: 'En blanco; escribe su nombre y extensión', icon: <Icon icon={FileAddIcon} size={16} />, run: () => newFile() },
    { id: 'folder', group: 'Nuevo', label: 'Carpeta nueva', hint: 'Admite rutas como src/app', icon: <Icon icon={FolderAddIcon} size={16} />, run: () => startNewFolder() },
    { id: 'open', group: 'Nuevo', label: 'Abrir de tu equipo', hint: 'Uno o varios archivos de texto', icon: <Icon icon={Upload04Icon} size={16} />, run: () => fileInput.current?.click() },
    ...TEMPLATES.map(t => ({ id: `tpl-${t.id}`, group: 'Plantillas', label: t.label, hint: t.hint, icon: t.folder ? <FolderIcon /> : <FileBadge name={t.label} />, run: () => fromTemplate(t.id) })),
  ];
  const closeCreate = refocus => { setCreateOpen(false); if (refocus) (expanded ? createBtnWide : createBtn).current?.focus(); };
  const isJs = lang.id === 'javascript', isMd = lang.id === 'markdown';
  const commands = [
    { id: 'gh', group: 'GitHub', label: readRepo() ? 'Subir cambios a GitHub' : 'Conectar GitHub y crear repositorio', icon: <GitHubMark size={14} />, run: () => openGithub('repo'), keywords: 'git repositorio commit push' },
    { id: 'gist', group: 'GitHub', label: 'Publicar el archivo como Gist', icon: <Icon icon={Share08Icon} />, run: () => openGithub('gist'), keywords: 'compartir' },
    { id: 'run', group: 'Código', label: 'Ejecutar JavaScript', icon: <Icon icon={PlayIcon} />, keys: 'Ctrl+Enter', run: runCode, disabled: !isJs, why: 'solo JavaScript' },
    { id: 'format', group: 'Código', label: 'Formatear documento (Prettier)', icon: <Icon icon={MagicWand01Icon} />, keys: 'Shift+Alt+F', run: formatNow },
    { id: 'preview', group: 'Código', label: mdPreview ? 'Cerrar vista previa' : 'Vista previa de Markdown', icon: <Icon icon={ViewIcon} />, run: togglePreview, disabled: !isMd && !mdPreview, why: 'solo Markdown' },
    ...(isMd ? [
      { id: 'md-bold', group: 'Markdown', label: 'Negrita', icon: <Icon icon={TextBoldIcon} />, keys: 'Ctrl+B', run: () => mdCmd('bold') },
      { id: 'md-highlight', group: 'Markdown', label: 'Resaltar texto', icon: <Icon icon={HighlighterIcon} />, keys: 'Ctrl+Shift+H', run: () => mdCmd('highlight'), keywords: 'marcar subrayar' },
      { id: 'md-table', group: 'Markdown', label: 'Insertar tabla', icon: <Icon icon={Table01Icon} />, run: () => mdCmd('table', { cols: 3, rows: 2 }) },
      ...(readFrontMatter(file.doc)?.title ? [{ id: 'md-title-icon', group: 'Markdown', label: 'Icono del título…', icon: <Icon icon={AFRICAN_TREE} />, keywords: 'notion cabecera emoji símbolo',
        run: () => { const el = editor.current?.titleIconAnchor(); if (el) setTitleIconAt(el); else setToast({ text: 'El editor se está cargando: inténtalo en un momento.' }); } }] : []),
      { id: 'md-toc', group: 'Markdown', label: 'Insertar índice de títulos', icon: <Icon icon={ListViewIcon} />, run: () => mdCmd('toc'), keywords: 'contenido tabla de contenidos' },
    ] : []),
    { id: 'search', group: 'Editar', label: 'Buscar y reemplazar', icon: <Icon icon={SearchReplaceIcon} />, keys: 'Ctrl+F', run: () => cmd('search') },
    { id: 'goto', group: 'Editar', label: 'Ir a la línea…', icon: <Icon icon={Navigation01Icon} />, keys: 'Ctrl+Alt+G', run: () => cmd('gotoLine') },
    { id: 'fold', group: 'Editar', label: 'Plegar todo', icon: <Icon icon={UnfoldLessIcon} />, keys: 'Ctrl+Alt+[', run: () => cmd('foldAll') },
    { id: 'unfold', group: 'Editar', label: 'Desplegar todo', icon: <Icon icon={UnfoldMoreIcon} />, keys: 'Ctrl+Alt+]', run: () => cmd('unfoldAll') },
    { id: 'wrap', group: 'Editar', label: wrap ? 'No ajustar líneas' : 'Ajustar líneas', icon: <Icon icon={TextWrapIcon} />, run: () => toggleWrap() },
    { id: 'theme', group: 'Vista', label: prefs.dark ? 'Tema claro' : 'Tema oscuro', icon: <Icon icon={prefs.dark ? Sun03Icon : Moon02Icon} />, run: () => setPrefs(p => ({ ...p, dark: !p.dark })) },
    { id: 'zoomin', group: 'Vista', label: 'Letra más grande', icon: <Icon icon={ZoomInAreaIcon} />, run: () => zoom(1) },
    { id: 'zoomout', group: 'Vista', label: 'Letra más pequeña', icon: <Icon icon={ZoomOutAreaIcon} />, run: () => zoom(-1) },
    { id: 'console', group: 'Vista', label: consoleOpen ? 'Ocultar la consola' : 'Mostrar la consola', icon: <Icon icon={TerminalIcon} />, run: () => setConsoleOpen(v => !v) },
    { id: 'wide', group: 'Vista', label: expanded ? 'Vista compacta' : 'Vista amplia', icon: <Icon icon={expanded ? ArrowShrink01Icon : ArrowExpand01Icon} />, run: () => setExpanded(v => !v) },
    { id: 'new', group: 'Archivos', label: 'Archivo nuevo', icon: <Icon icon={PlusSignIcon} />, run: () => newFile() },
    { id: 'newfolder', group: 'Archivos', label: 'Carpeta nueva', icon: <Icon icon={FolderAddIcon} />, run: () => startNewFolder(), keywords: 'directorio crear' },
    { id: 'explorer', group: 'Archivos', label: prefs.explorer ? 'Ocultar el explorador de archivos' : 'Ver el explorador de archivos', icon: <Icon icon={Folder01Icon} />, run: () => setExplorer(v => !v), keywords: 'árbol carpetas' },
    ...TEMPLATES.map(t => ({ id: `tpl-${t.id}`, group: 'Crear', label: `Crear ${t.label}`, icon: <Icon icon={FileAddIcon} />, run: () => fromTemplate(t.id), keywords: `plantilla ${t.hint}` })),
    { id: 'open', group: 'Archivos', label: 'Abrir archivos de tu equipo', icon: <Icon icon={Upload04Icon} />, run: () => fileInput.current?.click() },
    { id: 'rename', group: 'Archivos', label: 'Cambiar el nombre del archivo', icon: <Icon icon={FileCodeIcon} />, run: () => setRenaming(true) },
    { id: 'download', group: 'Archivos', label: 'Descargar el archivo', icon: <Icon icon={Download04Icon} />, run: () => download(docNow(), baseName(file.name)) },
    { id: 'zip', group: 'Archivos', label: 'Descargar todo en ZIP', icon: <Icon icon={FileZipIcon} />, run: zipAll },
    { id: 'copy', group: 'Archivos', label: 'Copiar el código', icon: <Icon icon={Copy01Icon} />, run: () => copy() },
  ];

  React.useEffect(() => {
    if (!expanded) return undefined;
    // Escape cierra la vista amplia, salvo que antes deba cerrar algo abierto: la búsqueda o «ir a línea» de CodeMirror, el
    // autocompletado, o una ventana nuestra. Se mira en la fase de captura, antes de que CodeMirror lo use (él siempre lo marca
    // como usado, para su modo de salir con Tab, así que defaultPrevented no sirve para decidir).
    const onKey = e => {
      if (e.key !== 'Escape' || document.querySelector('.hce-modal-backdrop, .hce-picker, .hce-create, .hce-explorer-new')) return;
      if (host.current?.shadowRoot?.querySelector('.cm-panel, .cm-tooltip-autocomplete')) return;
      setExpanded(false);
    };
    window.addEventListener('keydown', onKey, true);
    const html = document.documentElement, prev = html.style.overflow; html.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey, true); html.style.overflow = prev; };
  }, [expanded]);

  const lines = file.doc.split('\n');
  const tool = (id, icon, label, onClick, o: any = {}) => <button key={id} type="button" className={`hce-tool${o.accent ? ' hce-tool--accent' : ''}${o.done ? ' is-done' : ''}`} data-tool={id}
    aria-label={label} title={`${label}${o.keys ? ` (${o.keys})` : ''}`} aria-pressed={o.pressed} disabled={o.disabled} onClick={onClick}>
    {icon}<span className="hce-tool-label">{o.short || label}</span>{o.dot && <i className="hce-tool-dot" aria-hidden="true" />}</button>;
  const sep = k => <span key={k} className="hce-tool-sep" aria-hidden="true" />;
  // La barra se pinta en la tarjeta y en la vista amplia: cada una con su botón (+), para que el menú se abra debajo del que se tocó.
  const syncProps={folder:syncFolder,ready:syncReady,busy:syncBusy||Object.values<any>(diskSaves).some(s=>s.busy),persistent:syncPersistent,supported:syncSupported,dark:prefs.dark,onChoose:chooseSyncFolder,onUnlink:unlinkSyncFolder};
  const toolbarFor = wide => <div ref={watchToolbarFit} className="hce-toolbar" role="toolbar" aria-label="Herramientas del editor" onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'p') { e.preventDefault(); setPanel('palette'); } }}>
    <span className="hce-hfm-brand" title="Hashcod Flavored Markdown (HFM)" role="img" aria-label="Hashcod Flavored Markdown (HFM)"><HfmIcon/></span>
    {sep('hfm-brand')}
    <button ref={wide ? createBtnWide : createBtn} type="button" className="hce-tool hce-tool--create" data-tool="create" aria-label="Crear" title="Crear: archivo, carpeta, plantillas…"
      aria-haspopup="menu" aria-expanded={createOpen && wide === expanded} onClick={() => setCreateOpen(v => !v)}>
      <Icon icon={PlusSignIcon} size={15} /><span className="hce-tool-label">Crear</span>
      <svg className="hce-create-caret" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 4l2.5 2.5L7.5 4" stroke="currentColor" strokeWidth="1.4" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>
    {tool('files', <Icon icon={Folder01Icon} size={15} />, 'Explorador de archivos', () => setExplorer(v => !v), { short: 'Archivos', pressed: prefs.explorer })}
    {sep('s0')}
    {tool('github', <GitHubMark size={15} />, ghLinked ? (readRepo() ? 'GitHub: subir cambios' : 'GitHub: crear repositorio') : 'Conectar GitHub', () => openGithub('repo'), { short: 'GitHub', accent: true, dot: ghLinked })}
    {tool('gist', <Icon icon={Share08Icon} size={15} />, 'Publicar como Gist', () => openGithub('gist'), { short: 'Gist' })}
    {sep('s1')}
    {tool('run', <Icon icon={PlayIcon} size={15} />, 'Ejecutar JavaScript', runCode, { short: runState?.status === 'running' ? 'Ejecutando…' : 'Ejecutar', keys: 'Ctrl+Enter', disabled: runState?.status === 'running' })}
    {tool('format', <Icon icon={MagicWand01Icon} size={15} />, 'Formatear con Prettier', formatNow, { short: formatting ? 'Formateando…' : 'Formatear', keys: 'Shift+Alt+F', disabled: formatting })}
    {tool('preview', <Icon icon={ViewIcon} size={15} />, 'Vista previa de Markdown', togglePreview, { short: 'Vista previa', pressed: mdPreview })}
    {sep('s2')}
    {tool('search', <Icon icon={SearchReplaceIcon} size={15} />, 'Buscar y reemplazar', () => cmd('search'), { short: 'Buscar', keys: 'Ctrl+F' })}
    {tool('goto', <Icon icon={Navigation01Icon} size={15} />, 'Ir a la línea', () => cmd('gotoLine'), { short: 'Ir a línea', keys: 'Ctrl+Alt+G' })}
    {tool('fold', <Icon icon={UnfoldLessIcon} size={15} />, 'Plegar todo', () => cmd('foldAll'), { short: 'Plegar' })}
    {tool('unfold', <Icon icon={UnfoldMoreIcon} size={15} />, 'Desplegar todo', () => cmd('unfoldAll'), { short: 'Desplegar' })}
    {!isMd && <>
      {sep('file-actions')}
      {tool('wrap', <Icon icon={TextWrapIcon} size={15} />, 'Ajustar líneas', toggleWrap, { pressed: wrap })}
      <FolderSyncButton {...syncProps}/>
      {tool('copy', <Icon icon={copied ? Tick02Icon : Copy01Icon} size={15} />, copied ? 'Copiado' : 'Copiar', copy, { done: copied })}
      {tool('tokenize', <TokenizeRocketIcon />, 'Tokenizar archivo actual', tokenizeCurrent, { short: 'Tokenizar', disabled: tokenizing })}
    </>}
    {sep('s3')}
    {tool('console', <Icon icon={TerminalIcon} size={15} />, consoleOpen ? 'Ocultar la consola' : 'Mostrar la consola', () => setConsoleOpen(v => !v), { short: 'Consola', pressed: consoleOpen })}
    {tool('theme', <Icon icon={prefs.dark ? Sun03Icon : Moon02Icon} size={15} />, prefs.dark ? 'Tema claro' : 'Tema oscuro', () => setPrefs(p => ({ ...p, dark: !p.dark })), { short: prefs.dark ? 'Claro' : 'Oscuro', pressed: prefs.dark })}
    {tool('zoomout', <Icon icon={ZoomOutAreaIcon} size={15} />, 'Letra más pequeña', () => zoom(-1), { short: 'A−', disabled: prefs.fontSize <= 11 })}
    {tool('zoomin', <Icon icon={ZoomInAreaIcon} size={15} />, 'Letra más grande', () => zoom(1), { short: 'A+', disabled: prefs.fontSize >= 18 })}
    {sep('s4')}
    {tool('zip', <Icon icon={FileZipIcon} size={15} />, 'Descargar todo en ZIP', zipAll, { short: 'ZIP' })}
    <span className="hce-toolbar-spacer" />
    {tool('palette', <Icon icon={CommandIcon} size={15} />, 'Paleta de comandos', () => setPanel('palette'), { short: 'Comandos', keys: 'Ctrl+Shift+P' })}
  </div>;
  const folderInput = React.useRef(null), folderDone = React.useRef(false);
  const submitFolder = () => {
    const v = folderInput.current?.value.trim() || '';
    if (!v) { setNewFolder(null); return; }
    if (createFolder(newFolder?.parent ? `${newFolder.parent}/${v}` : v)) { folderDone.current = true; setNewFolder(null); }
  };
  React.useEffect(() => { folderDone.current = false; }, [newFolder]);
  const explorerPanel = prefs.explorer && <aside className="hce-explorer" aria-label="Explorador de archivos">
    <div className="hce-explorer-head">
      <b>Archivos</b><span className="hce-explorer-count" title={`${files.length} abiertos de ${MAX_FILES}`}>{files.length}</span>
      <span className="hce-toolbar-spacer" />
      <button type="button" className="hce-icon hce-icon--sm" aria-label="Archivo nuevo en la raíz" title="Archivo nuevo" onClick={() => newFile()}><Icon icon={FileAddIcon} size={13} /></button>
      <button type="button" className="hce-icon hce-icon--sm" aria-label="Carpeta nueva en la raíz" title="Carpeta nueva" onClick={() => startNewFolder()}><Icon icon={FolderAddIcon} size={13} /></button>
      <button type="button" className="hce-icon hce-icon--sm" aria-label="Plegar todas las carpetas" title="Plegar todas" onClick={collapseAll}><Icon icon={UnfoldLessIcon} size={13} /></button>
      <button type="button" className="hce-icon hce-icon--sm" aria-label="Cerrar el explorador" title="Cerrar" onClick={() => setExplorer(false)}><Icon icon={Cancel01Icon} size={12} /></button>
    </div>
    {newFolder && <form className="hce-explorer-new" onSubmit={e => { e.preventDefault(); submitFolder(); }}>
      <Icon icon={FolderAddIcon} size={14} />
      {newFolder.parent && <span className="hce-explorer-parent" title={newFolder.parent}>{newFolder.parent}/</span>}
      <input ref={folderInput} autoFocus placeholder={newFolder.parent ? 'nombre' : 'nombre o src/app'} aria-label={newFolder.parent ? `Nombre de la carpeta nueva dentro de ${newFolder.parent}` : 'Nombre de la carpeta nueva'}
        spellCheck={false} autoComplete="off" maxLength={200}
        onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); folderDone.current = true; setNewFolder(null); } }}
        onBlur={() => { if (!folderDone.current) { folderDone.current = true; const v = folderInput.current?.value.trim(); if (v) createFolder(newFolder.parent ? `${newFolder.parent}/${v}` : v); setNewFolder(null); } }} />
    </form>}
    <div className="hce-explorer-body">
      <FileTree tree={tree} activePath={file.name} collapsed={collapsed} onToggle={toggleFolder} onOpen={switchTo}
        onNewFileIn={dir => newFile(dir)} onNewFolderIn={dir => { expandTo(dir); startNewFolder(dir); }} onDeleteFolder={deleteFolder} emptyFolders={emptyFolders} />
    </div>
  </aside>;
  const consolePanel = consoleOpen && <div className="hce-console" role="region" aria-label="Consola">
    <div className="hce-console-head">
      <Icon icon={TerminalIcon} size={13} /><b>Consola</b>
      {runState?.status === 'running' && <span className="hce-run is-running">Ejecutando…</span>}
      {runState && runState.status !== 'running' && <span className={`hce-run is-${runState.status}`}>{runState.status === 'ok' ? 'Terminó' : runState.status === 'timeout' ? 'Detenido' : 'Con error'} · {runState.ms} ms</span>}
      <span className="hce-toolbar-spacer" />
      <button type="button" className="hce-icon hce-icon--sm" aria-label="Limpiar la consola" title="Limpiar" onClick={() => { setConsoleLines([]); setRunState(null); }}><Icon icon={Delete02Icon} size={13} /></button>
      <button type="button" className="hce-icon hce-icon--sm" aria-label="Ocultar la consola" title="Ocultar" onClick={() => setConsoleOpen(false)}><Icon icon={Cancel01Icon} size={12} /></button>
    </div>
    <div className="hce-console-body" aria-live="polite">
      {consoleLines.length === 0 && <p className="hce-console-empty">{isJs ? 'Pulsa Ejecutar (Ctrl+Enter): aquí sale lo que escriba console.log.' : 'Ejecutar funciona con JavaScript (.js).'}</p>}
      {consoleLines.map((l, i) => <pre key={i} className={`hce-console-line is-${l.type}`}><span>{l.t} ms</span>{l.text}</pre>)}
    </div>
  </div>;
  const previewPane = mdPreview && isMd && <div className="hce-md" aria-label="Vista previa de Markdown" onClick={onPreviewClick} onInput={onPreviewInput} onPointerDown={onDiagramDown} onPointerMove={onDiagramMove} onPointerUp={e=>finishDiagramDrag(e)} onPointerCancel={e=>finishDiagramDrag(e,true)} onLostPointerCapture={e=>finishDiagramDrag(e,true)} onKeyDown={onDiagramKey} dangerouslySetInnerHTML={{ __html: previewHtml }} />;
  // GitDock (code-editor/MarkdownGitDockButton.jsx): sube el archivo abierto tal como está (también lo no guardado) y abre lo que viene
  // de la bóveda como un archivo nuevo (con otro nombre si ya hay uno igual).
  const gitdockProps = {
    getCurrent: () => ({ name: baseName(file.name), doc: editor.current?.getDoc() ?? file.doc }),
    onOpen: (name, body) => {
      const taken = new Set(filesRef.current.map(f => f.name));
      let n = name, i = 2;
      while (taken.has(n)) n = name.replace(/\.md$/, `-${i++}.md`);
      return Boolean(addFile(n, body));
    },
    onToast: text => setToast({ text }),
    // el lector de la ventana grande pinta el Markdown con el mismo saneado (DOMPurify) que la vista previa
    renderMarkdown: md => needCore().then(core => core.tools.renderMarkdown(md, { readOnly: true })),
  };
  // Constancia PSOT (code-editor/MarkdownPsotButton.jsx): el documento abierto tal como está (también lo no guardado) es el activo.
  const psotProps = { getCurrent: gitdockProps.getCurrent, onToast: gitdockProps.onToast, loadCatalog: () => loadCore().then(core => core.tools.loadOcgCatalog()) };
  const mdBar = isMd && <MarkdownBar wrap={wrap} copied={copied} onWrap={toggleWrap} syncProps={syncProps} onCopy={copy} onTokenize={tokenizeCurrent} tokenizing={tokenizing} onSendMarkdown={sendMarkdown} onQrSnapshot={qrSnapshot} qrFileId={file.id} onExportPdf={()=>exportVisual('pdf')} exportingPdf={exportingFormat==='pdf'} onExportPng={()=>exportVisual('png')} exportingPng={exportingFormat==='png'} onExportHtml={()=>exportVisual('html')} exportingHtml={exportingFormat==='html'} onExportJson={()=>exportVisual('json')} exportingJson={exportingFormat==='json'} onExportSkill={exportSkill} psot={psotProps} onTrace={insertTrace} formats={mdFormats} onCmd={mdCmd} translate={translate} translating={translating} onTranslate={toggleTranslate} gitdock={gitdockProps} rules={prefs.mdRules} onRules={mdRules => setPrefs(p => ({ ...p, mdRules }))} dark={prefs.dark} />;
  const tokenLabel = tokenError ? 'Tokens no disponibles' : tokenCount === undefined ? 'Calculando tokens…' : `${tokenCount.toLocaleString('es-DO')} ${tokenCount === 1 ? 'token' : 'tokens'}`;
  const header = <div className="hce-header">
    <div className="hce-title">
      <Icon icon={FileCodeIcon} />
      {renaming === true
        ? <input className="hce-name-input" defaultValue={file.name} autoFocus aria-label="Nombre del archivo" spellCheck={false}
            onBlur={e => rename(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.currentTarget.blur(); setTimeout(() => editor.current?.focus(), 0); } if (e.key === 'Escape') setRenaming(false); }} />
        : <button type="button" className="hce-name" title="Cambiar el nombre (la extensión decide el lenguaje)" onClick={() => setRenaming(true)}>{file.name}</button>}
    </div>
    <div className="hce-actions">
      <KeyboardLayoutPicker value={prefs.keyboardLayout} onChange={keyboardLayout => setPrefs(p => ({ ...p, keyboardLayout }))} />
      {isMd && <span className="hce-md-stats" title="Tokens del documento completo (o200k_base), calculados localmente" aria-label={tokenLabel}>{tokenLabel}</span>}
      <button type="button" className="hce-icon" aria-label={expanded ? 'Vista compacta' : 'Vista amplia'} title={expanded ? 'Vista compacta (Esc)' : 'Vista amplia'} onClick={() => setExpanded(v => !v)}><Icon icon={expanded ? ArrowShrink01Icon : ArrowExpand01Icon} /></button>
    </div>
  </div>;
  const tabsFor = wide => <div className="hce-tabs" role="tablist" aria-label="Archivos abiertos">
    {files.map(f => <div key={f.id} className="hce-tab" data-active={f.id === active || undefined}>
      <button type="button" className={`hce-tab-save${diskSaves[f.id]?.busy ? " is-saving" : diskSaves[f.id]?.name === f.name && diskSaves[f.id]?.doc === f.doc ? " is-disk-saved" : ""}`} aria-label={`Guardar en el computador: ${baseName(f.name)}`} title={diskSaves[f.id]?.busy ? "Guardando…" : "Guardar en el computador"} disabled={!!diskSaves[f.id]?.busy||!syncReady||syncBusy} onClick={()=>saveToComputer(f.id)}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 3h13l4 4v14H3V3h1Zm3 0v7h10V3M7 21v-7h10v7"/></svg></button>
      {f.id === active && renaming === 'tab' && wide === expanded
        ? <input key={f.id} className="hce-tab-name-input" defaultValue={baseName(f.name)} aria-label="Renombrar pestaña" spellCheck={false} maxLength={120}
            ref={node => { if (node && !node.dataset.focused) { node.dataset.focused = '1'; node.focus(); const dot = node.value.lastIndexOf('.'); node.setSelectionRange(0, dot > 0 ? dot : node.value.length); } }}
            onBlur={e => { if (e.currentTarget.dataset.cancelled !== '1') renameTab(e.currentTarget.value); }}
            onKeyDown={e => {
              if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); e.currentTarget.blur(); }
              if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.currentTarget.dataset.cancelled = '1'; setRenaming(false); }
            }} />
        : <button type="button" role="tab" aria-selected={f.id === active} title={f.id === active ? f.name + ' · Pulsar para renombrar' : f.name} onClick={() => { if (f.id === active) setRenaming('tab'); else switchTo(f.id); }} onKeyDown={e => { if (e.key === 'F2' && f.id === active) { e.preventDefault(); setRenaming('tab'); } }}>{baseName(f.name)}</button>}
      <button type="button" className="hce-tab-close" aria-label={`Cerrar ${baseName(f.name)}`} onClick={() => closeFile(f.id)}><Icon icon={Cancel01Icon} size={11} /></button>
    </div>)}
    <button type="button" className="hce-tab-add" aria-label="Archivo nuevo" title="Archivo nuevo" onClick={() => newFile()}><Icon icon={PlusSignIcon} size={13} /></button>
    <button type="button" className="hce-tab-add" aria-label="Abrir archivos de tu equipo" title="Abrir archivos de tu equipo" onClick={() => fileInput.current?.click()}><Icon icon={Upload04Icon} size={13} /></button>
    <input ref={fileInput} type="file" multiple hidden onChange={openLocal} />
  </div>;
  const footer = <div className="hce-status" aria-live="polite">
    <span>Ln {cursor.line}, Col {cursor.col}{cursor.sel ? ` · ${cursor.sel} sel.` : ''}{cursor.cursors > 1 ? ` · ${cursor.cursors} cursores` : ''}</span>
    <span className="hce-hfm-status" title="Hashcod Flavored Markdown (HFM)" aria-label="Hashcod Flavored Markdown (HFM)"><HfmIcon/><span>HFM</span></span>
    <span className="hce-status-lines">{status === 'ready' ? cursor.lines : lines.length} líneas</span>
    <span className={`hce-saved is-${saved}`}>{saved === 'saved' ? 'Guardado' : saved === 'pending' ? 'Guardando…' : 'Sin espacio'}</span>
  </div>;
  // Mientras llega el núcleo: el código tal cual, con sus números y líneas resaltadas (como el CodeBlock estático).
  const preview = status !== 'ready' && <pre className="hce-preview" aria-hidden={status === 'loading'} onClick={start}>
    {lines.slice(0, 400).map((l, i) => <span key={i} className={`hce-preview-line${file.highlighted.includes(i + 1) ? ' is-hl' : ''}`}><i>{i + 1}</i>{l || ' '}</span>)}
  </pre>;

  return <section ref={card} className="v-calendar-example hce" aria-label="MCSI skill-creation">
    <div className="hce-intro">
      <span className="v-calendar-example__eyebrow">MCSI skill-creation</span>
      <span className="hce-hint"><Icon icon={Search01Icon} size={11} />Ctrl+F busca · clic en un número resalta la línea</span>
    </div>
    <div className={`hce-block${wrap ? ' is-wrap' : ''}${prefs.dark ? ' is-dark' : ''}`} data-status={status} style={{ '--hce-font-size': `${prefs.fontSize}px` } as React.CSSProperties}>
      {toolbarFor(false)}
      {tabsFor(false)}
      {mdBar}
      {header}
      <Main>
        {!expanded && explorerPanel}
        <div className={`hce-content${mdPreview && isMd && !expanded ? ' is-preview' : ''}`}>
          {!expanded && <div ref={slotInline} className="hce-slot" />}
          {!expanded && previewPane}
          {expanded && <div className="hce-placeholder">Editando en la vista amplia · <button type="button" className="hce-link" onClick={() => setExpanded(false)}>volver aquí</button></div>}
          {!expanded && preview}
          {status === 'error' && <div className="hce-error" role="alert">No se pudo cargar el editor. <button type="button" className="hce-link" onClick={() => { setStatus('idle'); setTimeout(start, 0); }}>Reintentar</button></div>}
        </div>
      </Main>
      {!expanded && consolePanel}
      {footer}
    </div>
    {expanded && createPortal(<div className="hce-wide-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setExpanded(false); }}>
      <div className={`hce-block hce-wide${wrap ? ' is-wrap' : ''}${prefs.dark ? ' is-dark' : ''}`} role="dialog" aria-modal="true" aria-label={`MCSI skill-creation: ${file.name}`} style={{ '--hce-font-size': `${prefs.fontSize}px` } as React.CSSProperties}>
        {toolbarFor(true)}
        {tabsFor(true)}
        {mdBar}
        {header}
        <Main>{explorerPanel}<div className={`hce-content${mdPreview && isMd ? ' is-split' : ''}`}><div ref={slotWide} className="hce-slot" />{previewPane}{preview}</div></Main>
        {consolePanel}
        {footer}
      </div>
    </div>, document.body)}
    {diagramPanel && diagramPanel.fileId===file.id && mdPreview && <DiagramEditorPanel key={diagramPanel.source+diagramPanel.index+diagramPanel.action+diagramPanel.nodeId} anchor={diagramAnchor} dark={prefs.dark} graph={diagramPanel.graph} action={diagramPanel.action} shape={diagramPanel.shape} nodeId={diagramPanel.nodeId} onClose={closeDiagram} onSave={op=>commitDiagram(diagramPanel,op)} />}
    {tracePicker && <MarkdownTracePicker key={tracePicker.fileId+tracePicker.block.id+tracePicker.mode} anchor={traceAnchor} block={tracePicker.block} mode={tracePicker.mode} dark={prefs.dark} onClose={closeTracePicker} onSave={saveTracePicker} />}
    {titleIconAt && isMd && (() => {
      const fm = readFrontMatter(file.doc);
      if (!fm?.title) return null;
      const done = refocus => { setTitleIconAt(null); if (refocus) setTimeout(() => editor.current?.focus(), 0); };
      return <TitleIconPicker anchorEl={titleIconAt} current={{ icon: fm.icon, color: fm.color, size: fm.size }} dark={prefs.dark} onClose={done}
        onPick={(id, color, size, close) => { editor.current?.setTitleIcon(id, color, size); if (close) { done(true); setToast({ text: `Icono «${titleIcon(id)?.name || id}» al final de la fila del título.` }); } }}
        onRemove={() => { editor.current?.setTitleIcon(null, null); done(true); setToast({ text: 'Se quitó el icono del título.' }); }} />;
    })()}
    {createOpen && <CreateMenu anchor={expanded ? createBtnWide : createBtn} items={createItems} dark={prefs.dark} onClose={closeCreate} />}
    {(panel === 'github' || panel === 'gist') && <GitHubPanel files={[...files.map(f => (f.id === active ? { ...f, doc: docNow() } : f)), ...emptyList.map(d => ({ id: `keep-${d}`, name: `${d}/.gitkeep`, doc: '', keep: true }))]} file={{ ...file, doc: docNow() }}
      initialTab={panel === 'gist' ? 'gist' : 'repo'} onClose={() => { setPanel(null); setGhLinked(Boolean(readToken())); }} onToast={text => setToast({ text })} />}
    {panel === 'palette' && <CommandPalette commands={commands} onClose={() => setPanel(null)} />}
    {toast && createPortal(<div className="hce-toast" role="status">{toast.text}{toast.undo && <button type="button" className="hce-link hce-link--light" onClick={undoClose}>Deshacer</button>}</div>, document.body)}
  </section>;
}
