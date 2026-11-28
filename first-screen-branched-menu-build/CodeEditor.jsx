// Editor de código debajo de la bitácora (docs/CODE_EDITOR.md). Anatomía del CodeBlock de shadcn/ui (MIT): cabecera con icono y
// título del archivo, acciones a la derecha (ajustar líneas, descargar, copiar) y contenido con números de línea y líneas
// resaltadas, aquí editable de verdad con CodeMirror 6 (code-editor/editor-core.js, cargado aparte al aparecer en pantalla).
// Varios archivos en pestañas, abrir archivos del equipo, vista amplia, barra de estado y guardado automático en este navegador.
import React from 'react';
import { createPortal } from 'react-dom';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  FileCodeIcon, TextWrapIcon, Download04Icon, Copy01Icon, Tick02Icon, ArrowExpand01Icon, ArrowShrink01Icon, PlusSignIcon, Cancel01Icon,
  Upload04Icon, Search01Icon,
} from '@hugeicons/core-free-icons';
import './code-editor.css';

const CORE_URL = '/components/code-editor/bundle-entry.js?v=20261128-editor1';
const STORE_KEY = 'hashcodCodeEditor';
const MAX_FILES = 12, MAX_FILE = 512 * 1024, MAX_OPEN = 1024 * 1024;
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

const EXT = { ts: 'ts', mts: 'ts', cts: 'ts', tsx: 'tsx', js: 'js', mjs: 'js', cjs: 'js', jsx: 'jsx', py: 'py', html: 'html', htm: 'html', css: 'css',
  json: 'json', md: 'md', markdown: 'md', php: 'php', sql: 'sql', java: 'java', c: 'cpp', h: 'cpp', cc: 'cpp', cpp: 'cpp', hpp: 'cpp',
  rs: 'rs', go: 'go', xml: 'xml', svg: 'xml', yml: 'yaml', yaml: 'yaml', sh: 'sh', bash: 'sh', zsh: 'sh', rb: 'rb', swift: 'swift', kt: 'kt', txt: 'txt' };
const LANG_NAME = { ts: 'TypeScript', tsx: 'TSX', js: 'JavaScript', jsx: 'JSX', py: 'Python', html: 'HTML', css: 'CSS', json: 'JSON', md: 'Markdown',
  php: 'PHP', sql: 'SQL', java: 'Java', cpp: 'C / C++', rs: 'Rust', go: 'Go', xml: 'XML', yaml: 'YAML', sh: 'Shell', rb: 'Ruby', swift: 'Swift', kt: 'Kotlin', txt: 'Texto' };
const LANG_DEFAULT_EXT = { ts: 'ts', tsx: 'tsx', js: 'js', jsx: 'jsx', py: 'py', html: 'html', css: 'css', json: 'json', md: 'md', php: 'php', sql: 'sql',
  java: 'java', cpp: 'cpp', rs: 'rs', go: 'go', xml: 'xml', yaml: 'yaml', sh: 'sh', rb: 'rb', swift: 'swift', kt: 'kt', txt: 'txt' };
const langOf = name => EXT[(String(name).split('.').pop() || '').toLowerCase()] || 'txt';
const baseName = name => String(name).split('/').pop() || 'archivo.txt';
const cleanName = name => String(name).replace(/[\\:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
const uid = () => Math.random().toString(36).slice(2, 10);

function readStore() {
  try {
    const d = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (d && Array.isArray(d.files) && d.files.length && d.files.every(f => typeof f.name === 'string' && typeof f.doc === 'string')) {
      return { files: d.files.slice(0, MAX_FILES).map(f => ({ id: f.id || uid(), name: f.name, doc: f.doc, highlighted: Array.isArray(f.highlighted) ? f.highlighted.filter(Number.isInteger) : [] })),
        active: d.active, wrap: Boolean(d.wrap) };
    }
  } catch { /* sin almacenamiento o datos rotos: se empieza de cero */ }
  const id = uid();
  return { files: [{ id, name: 'app/api/chat/route.ts', doc: SAMPLE, highlighted: [6, 7, 8, 9, 10] }], active: id, wrap: false };
}

let corePromise = null;
function loadCore() {
  corePromise = corePromise || import(/* @vite-ignore */ CORE_URL).then(m => m.core).catch(e => { corePromise = null; throw e; });
  return corePromise;
}

function download(value, filename) {
  const url = URL.createObjectURL(new Blob([value], { type: 'text/plain;charset=utf-8' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export default function CodeEditor() {
  const initial = React.useMemo(readStore, []);
  const [files, setFiles] = React.useState(initial.files);
  const [active, setActive] = React.useState(initial.files.some(f => f.id === initial.active) ? initial.active : initial.files[0].id);
  const [wrap, setWrap] = React.useState(initial.wrap);
  const [expanded, setExpanded] = React.useState(false);
  const [status, setStatus] = React.useState('idle'); // idle | loading | ready | error
  const [cursor, setCursor] = React.useState({ line: 1, col: 1, sel: 0, lines: 1, cursors: 1 });
  const [copied, setCopied] = React.useState(false);
  const [saved, setSaved] = React.useState('saved'); // saved | pending | full
  const [toast, setToast] = React.useState(null);
  const [renaming, setRenaming] = React.useState(false);
  const card = React.useRef(null), slotInline = React.useRef(null), slotWide = React.useRef(null), host = React.useRef(null);
  const editor = React.useRef(null), fileInput = React.useRef(null), filesRef = React.useRef(files), activeRef = React.useRef(active);
  filesRef.current = files; activeRef.current = active;
  const file = files.find(f => f.id === active) || files[0];
  const lang = langOf(file.name);

  // El nodo del editor es uno solo: se mueve entre la tarjeta y la vista amplia sin perder el deshacer ni el cursor.
  if (!host.current && typeof document !== 'undefined') { host.current = document.createElement('div'); host.current.className = 'hce-host'; }
  React.useLayoutEffect(() => {
    const slot = expanded ? slotWide.current : slotInline.current;
    if (slot && host.current && host.current.parentNode !== slot) slot.appendChild(host.current);
    editor.current?.measure();
    if (expanded) setTimeout(() => editor.current?.focus(), 30);
  }, [expanded, status]);

  // Guardado automático (medio segundo después de escribir), solo en este navegador.
  React.useEffect(() => {
    setSaved('pending');
    const t = setTimeout(() => {
      try {
        const data = JSON.stringify({ files, active, wrap });
        if (data.length > 4.5 * 1024 * 1024) { setSaved('full'); return; }
        localStorage.setItem(STORE_KEY, data); setSaved('saved');
      } catch { setSaved('full'); }
    }, 450);
    return () => clearTimeout(t);
  }, [files, active, wrap]);

  React.useEffect(() => { if (!toast) return undefined; const t = setTimeout(() => setToast(null), toast.undo ? 6000 : 2600); return () => clearTimeout(t); }, [toast]);

  // Cargar el núcleo cuando la tarjeta aparece en pantalla (o al tocarla).
  const start = React.useCallback(() => {
    if (editor.current || status === 'loading') return;
    setStatus('loading');
    loadCore().then(core => {
      if (editor.current) return;
      host.current.textContent = '';
      const f = filesRef.current.find(x => x.id === activeRef.current) || filesRef.current[0];
      editor.current = core.mount(host.current, {
        doc: f.doc, lang: langOf(f.name), wrap, highlighted: f.highlighted,
        onChange: doc => setFiles(list => list.map(x => (x.id === activeRef.current ? { ...x, doc } : x))),
        onHighlight: highlighted => setFiles(list => list.map(x => (x.id === activeRef.current ? { ...x, highlighted } : x))),
        onCursor: setCursor,
        onSave: () => setToast({ text: 'Guardado en este navegador.' }),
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
    const f = files.find(x => x.id === id); if (!f || id === active) return;
    activeRef.current = id; setActive(id); setRenaming(false);
    if (editor.current) { editor.current.setDoc(f.doc, f.highlighted); editor.current.setLang(langOf(f.name)); }
  };
  const addFile = (name, doc = '', focus = true) => {
    if (files.length >= MAX_FILES) { setToast({ text: `Máximo ${MAX_FILES} archivos abiertos: cierra uno antes.` }); return; }
    const f = { id: uid(), name, doc, highlighted: [] };
    setFiles(list => [...list, f]); activeRef.current = f.id; setActive(f.id);
    if (editor.current) { editor.current.setDoc(doc, []); editor.current.setLang(langOf(name)); if (focus) setTimeout(() => editor.current?.focus(), 0); }
  };
  const newFile = () => {
    let n = 1; while (files.some(f => f.name === `sin-titulo-${n}.${LANG_DEFAULT_EXT[lang] || 'txt'}`)) n++;
    // El foco va al nombre (para escribirlo ya); Enter lo confirma y el editor toma el foco.
    addFile(`sin-titulo-${n}.${LANG_DEFAULT_EXT[lang] || 'txt'}`, '', false);
    setRenaming(true);
  };
  const closeFile = id => {
    const idx = files.findIndex(f => f.id === id), closed = files[idx];
    const rest = files.filter(f => f.id !== id);
    const list = rest.length ? rest : [{ id: uid(), name: 'sin-titulo-1.txt', doc: '', highlighted: [] }];
    setFiles(list);
    if (id === active) {
      const next = list[Math.min(idx, list.length - 1)];
      activeRef.current = next.id; setActive(next.id);
      if (editor.current) { editor.current.setDoc(next.doc, next.highlighted); editor.current.setLang(langOf(next.name)); }
    }
    if (closed.doc.trim()) setToast({ text: `Cerraste «${baseName(closed.name)}».`, undo: closed, at: idx });
  };
  const undoClose = () => {
    const { undo, at } = toast; setToast(null);
    setFiles(list => { const l = list.filter(f => !(f.doc === '' && /^sin-titulo-1\.txt$/.test(f.name) && list.length === 1)); l.splice(Math.min(at, l.length), 0, undo); return l; });
    activeRef.current = undo.id; setActive(undo.id);
    if (editor.current) { editor.current.setDoc(undo.doc, undo.highlighted); editor.current.setLang(langOf(undo.name)); }
  };
  const rename = value => {
    const name = cleanName(value);
    setRenaming(false);
    if (!name || name === file.name) return;
    setFiles(list => list.map(f => (f.id === active ? { ...f, name } : f)));
    editor.current?.setLang(langOf(name));
  };
  const changeLang = next => {
    const stem = file.name.includes('.') ? file.name.slice(0, file.name.lastIndexOf('.')) : file.name;
    rename(`${stem}.${LANG_DEFAULT_EXT[next]}`);
  };
  const toggleWrap = () => { const next = !wrap; setWrap(next); editor.current?.setWrap(next); };
  const copy = async () => {
    try { await navigator.clipboard.writeText(editor.current?.getDoc() ?? file.doc); setCopied(true); setTimeout(() => setCopied(false), 1800); }
    catch { setToast({ text: 'Tu navegador no dejó copiar: selecciona el texto y usa Ctrl+C.' }); }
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

  React.useEffect(() => {
    if (!expanded) return undefined;
    const onKey = e => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.hce-wide .cm-panels, .hce-wide .cm-tooltip-autocomplete')) { e.preventDefault(); setExpanded(false); } };
    window.addEventListener('keydown', onKey);
    const html = document.documentElement, prev = html.style.overflow; html.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); html.style.overflow = prev; };
  }, [expanded]);

  const lines = file.doc.split('\n');
  const header = <div className="hce-header">
    <div className="hce-title">
      <Icon icon={FileCodeIcon} />
      {renaming
        ? <input className="hce-name-input" defaultValue={file.name} autoFocus aria-label="Nombre del archivo" spellCheck={false}
            onBlur={e => rename(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.currentTarget.blur(); setTimeout(() => editor.current?.focus(), 0); } if (e.key === 'Escape') setRenaming(false); }} />
        : <button type="button" className="hce-name" title="Cambiar el nombre (la extensión decide el lenguaje)" onClick={() => setRenaming(true)}>{file.name}</button>}
    </div>
    <div className="hce-actions">
      <button type="button" className="hce-icon" aria-label="Ajustar líneas" title="Ajustar líneas" aria-pressed={wrap} onClick={toggleWrap}><Icon icon={TextWrapIcon} /></button>
      <button type="button" className="hce-icon" aria-label="Descargar" title={`Descargar ${baseName(file.name)}`} onClick={() => download(editor.current?.getDoc() ?? file.doc, baseName(file.name))}><Icon icon={Download04Icon} /></button>
      <button type="button" className={`hce-icon${copied ? ' is-done' : ''}`} aria-label={copied ? 'Copiado' : 'Copiar'} title="Copiar" onClick={copy}><Icon icon={copied ? Tick02Icon : Copy01Icon} /></button>
      <button type="button" className="hce-icon" aria-label={expanded ? 'Vista compacta' : 'Vista amplia'} title={expanded ? 'Vista compacta (Esc)' : 'Vista amplia'} onClick={() => setExpanded(v => !v)}><Icon icon={expanded ? ArrowShrink01Icon : ArrowExpand01Icon} /></button>
    </div>
  </div>;
  const tabs = <div className="hce-tabs" role="tablist" aria-label="Archivos abiertos">
    {files.map(f => <div key={f.id} className="hce-tab" data-active={f.id === active || undefined}>
      <button type="button" role="tab" aria-selected={f.id === active} title={f.name} onClick={() => switchTo(f.id)} onDoubleClick={() => setRenaming(true)}>{baseName(f.name)}</button>
      <button type="button" className="hce-tab-close" aria-label={`Cerrar ${baseName(f.name)}`} onClick={() => closeFile(f.id)}><Icon icon={Cancel01Icon} size={11} /></button>
    </div>)}
    <button type="button" className="hce-tab-add" aria-label="Archivo nuevo" title="Archivo nuevo" onClick={newFile}><Icon icon={PlusSignIcon} size={13} /></button>
    <button type="button" className="hce-tab-add" aria-label="Abrir archivos de tu equipo" title="Abrir archivos de tu equipo" onClick={() => fileInput.current?.click()}><Icon icon={Upload04Icon} size={13} /></button>
    <input ref={fileInput} type="file" multiple hidden onChange={openLocal} />
  </div>;
  const footer = <div className="hce-status" aria-live="polite">
    <span>Ln {cursor.line}, Col {cursor.col}{cursor.sel ? ` · ${cursor.sel} sel.` : ''}{cursor.cursors > 1 ? ` · ${cursor.cursors} cursores` : ''}</span>
    <label className="hce-lang" title="Cambiar el lenguaje (cambia la extensión del archivo)">
      <span className="hce-sr">Lenguaje</span>
      <select value={lang} onChange={e => changeLang(e.target.value)}>{Object.entries(LANG_NAME).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
    </label>
    <span className="hce-status-lines">{status === 'ready' ? cursor.lines : lines.length} líneas</span>
    <span className={`hce-saved is-${saved}`}>{saved === 'saved' ? 'Guardado' : saved === 'pending' ? 'Guardando…' : 'Sin espacio'}</span>
  </div>;
  // Mientras llega el núcleo: el código tal cual, con sus números y líneas resaltadas (como el CodeBlock estático).
  const preview = status !== 'ready' && <pre className="hce-preview" aria-hidden={status === 'loading'} onClick={start}>
    {lines.slice(0, 400).map((l, i) => <span key={i} className={`hce-preview-line${file.highlighted.includes(i + 1) ? ' is-hl' : ''}`}><i>{i + 1}</i>{l || ' '}</span>)}
  </pre>;

  return <section ref={card} className="v-calendar-example hce" aria-label="Editor de código">
    <div className="hce-intro">
      <span className="v-calendar-example__eyebrow">Editor de código</span>
      <span className="hce-hint"><Icon icon={Search01Icon} size={11} />Ctrl+F busca · clic en un número resalta la línea</span>
    </div>
    <div className={`hce-block${wrap ? ' is-wrap' : ''}`} data-status={status}>
      {tabs}
      {header}
      <div className="hce-content">
        {!expanded && <div ref={slotInline} className="hce-slot" />}
        {expanded && <div className="hce-placeholder">Editando en la vista amplia · <button type="button" className="hce-link" onClick={() => setExpanded(false)}>volver aquí</button></div>}
        {!expanded && preview}
        {status === 'error' && <div className="hce-error" role="alert">No se pudo cargar el editor. <button type="button" className="hce-link" onClick={() => { setStatus('idle'); setTimeout(start, 0); }}>Reintentar</button></div>}
      </div>
      {footer}
    </div>
    {expanded && createPortal(<div className="hce-wide-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setExpanded(false); }}>
      <div className={`hce-block hce-wide${wrap ? ' is-wrap' : ''}`} role="dialog" aria-modal="true" aria-label={`Editor de código: ${file.name}`}>
        {tabs}
        {header}
        <div className="hce-content"><div ref={slotWide} className="hce-slot" />{preview}</div>
        {footer}
      </div>
    </div>, document.body)}
    {toast && createPortal(<div className="hce-toast" role="status">{toast.text}{toast.undo && <button type="button" className="hce-link hce-link--light" onClick={undoClose}>Deshacer</button>}</div>, document.body)}
  </section>;
}
