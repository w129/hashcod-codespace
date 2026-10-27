import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Download, FileText, HardDrive, Plus, Save, Search, ShieldCheck, Trash2, Upload, X } from 'lucide-react';
import { Markdown } from './control-ui/markdown.jsx';
import { openMarkdownStore } from './markdown-store.js';
import MarkdownEditingTools from './MarkdownEditingTools';
import YuqueImport from './YuqueImport';
import MarkdownFontPicker from './MarkdownFontPicker';
import MarkdownHighlightTools from './MarkdownHighlightTools';
import MarkdownMathTools from './MarkdownMathTools';
import HighlightedMarkdownEditor from './HighlightedMarkdownEditor';
import MarkdownPreviewFind from './MarkdownPreviewFind';
import { DEFAULT_MARKDOWN_FONT, MARKDOWN_FONT_SIZES } from './markdown-font-loader.js';
import './MarkdownLibrary.css';
import './markdown-typography.css';

const LIMIT = 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMPTY = { id: undefined, title: '', content: '', updatedAt: undefined };
function bytes(value) {
  if (!Number.isFinite(value)) return 'Sin estimación';
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(2)} GB`;
  if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(1)} MB`;
  if (value >= 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${Math.max(0, Math.round(value))} B`;
}
function download(content, name, type = 'text/markdown;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a'); link.href = url; link.download = name;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export default function MarkdownLibrary({ onClose }) {
  const [ready, setReady] = useState(false);
  const [rows, setRows] = useState([]);
  const [draft, setDraft] = useState(EMPTY);
  const [saved, setSaved] = useState(EMPTY);
  const [query, setQuery] = useState('');
  const [view, setView] = useState('split');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [searching, setSearching] = useState(false);
  const [quota, setQuota] = useState(null);
  const [quotaMessage, setQuotaMessage] = useState('Consultando espacio del navegador…');
  const [persistent, setPersistent] = useState(false);
  const [stats, setStats] = useState({ count: 0, documentBytes: 0 });
  const [confirmation, setConfirmation] = useState(null);
  const [documentEpoch, setDocumentEpoch] = useState(0);
  const [typography, setTypography] = useState({ family: DEFAULT_MARKDOWN_FONT, scale: 'base' });
  const [highlight, setHighlight] = useState({ language: 'markdown', query: '', caseSensitive: false, activeIndex: 0 });
  const store = useRef(null), owner = useRef(null), panel = useRef(null), fileInput = useRef(null), alive = useRef(true), searchSequence = useRef(0);
  const dirty = draft.title !== saved.title || draft.content !== saved.content;
  const dirtyRef = useRef(dirty); dirtyRef.current = dirty;
  const busyRef = useRef(busy); busyRef.current = busy;
  const titleRef = useRef(null), editorRef = useRef(null), draftRef = useRef(draft), epochRef = useRef(0);
  draftRef.current = draft;
  function replaceDocument(next) {
    draftRef.current = next; setDraft(next); setSaved(next);
    epochRef.current += 1; setDocumentEpoch(epochRef.current);
  }
  function editContent(content) {
    if (typeof content !== 'string' || new TextEncoder().encode(content).length > LIMIT) { setError('El documento admite hasta 1 MB. Exporta o divide el contenido.'); return; }
    setDraft(value => ({ ...value, content }));
  }
  function insertMathText(text) {
    if (!ready || busyRef.current || typeof text !== 'string') return false;
    const source = draftRef.current.content.replace(/\r\n?/g, '\n');
    const editor = editorRef.current, start = editor?.selectionStart ?? source.length, end = editor?.selectionEnd ?? source.length;
    const next = source.slice(0, start) + text + source.slice(end);
    if (new TextEncoder().encode(next).length > LIMIT) { setError('El documento admite hasta 1 MB.'); return false; }
    editContent(next); setView(value => value === 'preview' ? 'edit' : value);
    requestAnimationFrame(() => { editorRef.current?.focus(); editorRef.current?.setSelectionRange(start + text.length, start + text.length); });
    return true;
  }
  function applyCorrections(content, snapshot) {
    const current = draftRef.current;
    if (current.content !== snapshot.content || current.title !== snapshot.title || epochRef.current !== snapshot.documentKey) { setError('El documento cambió. Prepara las correcciones de nuevo.'); return; }
    editContent(content); setNotice('Correcciones aplicadas al borrador. Pulsa Guardar para conservarlas.');
  }
  function importConverted(content, title) {
    if (typeof content !== 'string' || new TextEncoder().encode(content).length > LIMIT) { setError('El documento supera el límite de 1 MB.'); return; }
    request(() => { replaceDocument({ ...EMPTY }); setDraft({ ...EMPTY, title, content }); setNotice('Conversión aplicada al editor. Pulsa Guardar para conservarla.'); setError(''); });
  }
  function goToLine(line) {
    if (!Number.isInteger(line) || line < 1) return;
    const current = draftRef.current.content.replace(/\r\n?/g, '\n'); let start = 0;
    for (let i = 1; i < line; i++) { const next = current.indexOf('\n', start); if (next < 0) { start = current.length; break; } start = next + 1; }
    let end = current.indexOf('\n', start); if (end < 0) end = current.length;
    setView('edit'); requestAnimationFrame(() => { const editor = editorRef.current; editor?.focus(); editor?.setSelectionRange(start, end); if (editor) editor.scrollTop = Math.max(0, (line - 3) * 20); });
  }
  const refreshQuota = useCallback(async () => {
    const [estimate, persistence] = await Promise.allSettled([
      Promise.resolve().then(() => navigator.storage?.estimate?.()),
      Promise.resolve().then(() => navigator.storage?.persisted?.()),
    ]);
    if (!alive.current) return;
    const value = estimate.status === 'fulfilled' ? estimate.value : null;
    if (Number.isFinite(value?.quota) && value.quota > 0 && Number.isFinite(value?.usage)) {
      setQuota(value); setQuotaMessage('');
    } else {
      setQuota(null);
      setQuotaMessage(!window.isSecureContext ? 'Abre la plataforma con HTTPS para acceder al almacenamiento del navegador.' : !navigator.storage?.estimate ? 'Este navegador no informa su cuota. El guardado local puede seguir disponible.' : 'El navegador no permitió consultar su cuota. Revisa los permisos de datos del sitio y vuelve a consultar.');
    }
    if (persistence.status === 'fulfilled' && typeof persistence.value === 'boolean') setPersistent(persistence.value);
  }, []);
  const refresh = useCallback(async (search = '') => {
    if (!store.current) return;
    const sequence = ++searchSequence.current;
    setSearching(true);
    try {
      const [nextRows, nextStats] = await Promise.all([store.current.list(search), store.current.stats()]);
      if (alive.current && sequence === searchSequence.current) { setRows(nextRows); setStats(nextStats); }
    } finally { if (alive.current && sequence === searchSequence.current) setSearching(false); }
  }, []);
  const checkSession = useCallback(async () => {
    const response = await fetch('/api/platform-auth?action=session', { credentials: 'same-origin', cache: 'no-store', headers: { 'X-Requested-With': 'XMLHttpRequest' } });
    const session = await response.json();
    if (!response.ok || !session.signedIn || !UUID.test(session.userId || '')) throw Object.assign(new Error('Inicia sesión para abrir tu biblioteca local. Si tenías cambios sin guardar, puedes exportar el documento antes de cerrar.'), { code: 'SESSION' });
    if (owner.current && owner.current !== session.userId) throw Object.assign(new Error('La cuenta cambió. Cierra y vuelve a abrir la biblioteca.'), { code: 'ACCOUNT_CHANGED' });
    return session.userId;
  }, []);
  useEffect(() => {
    alive.current = true;
    const previous = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panel.current?.focus();
    refreshQuota();
    (async () => {
      try {
        const id = await checkSession();
        if (!alive.current) return;
        owner.current = id;
        const connection = await openMarkdownStore(id);
        if (!alive.current) { await connection.close(); return; }
        store.current = connection;
        await checkSession();
        await refresh(); await refreshQuota();
        if (alive.current) setReady(true);
      } catch (cause) { if (alive.current) setError(cause.message || 'No se pudo abrir el almacenamiento de este navegador.'); }
    })();
    const verifyAccount = async () => {
      if (!owner.current || document.visibilityState === 'hidden') return;
      try { await checkSession(); }
      catch (cause) {
        if (!['SESSION', 'ACCOUNT_CHANGED'].includes(cause.code)) { if (alive.current) setError('No se pudo verificar la sesión. Revisa tu conexión antes de guardar.'); return; }
        const connection = store.current; store.current = null;
        await connection?.close();
        if (alive.current) { setReady(false); setRows([]); if (cause.code === 'ACCOUNT_CHANGED') { replaceDocument(EMPTY); } setError(cause.message || 'La sesión terminó. Vuelve a iniciar sesión.'); }
      }
    };
    const refreshStorage = () => { if (document.visibilityState !== 'hidden') refreshQuota(); };
    const interval = setInterval(() => { verifyAccount(); refreshStorage(); }, 30000);
    window.addEventListener('focus', verifyAccount);
    window.addEventListener('focus', refreshStorage);
    const beforeUnload = event => { if (dirtyRef.current) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      alive.current = false; clearInterval(interval); window.removeEventListener('focus', verifyAccount); window.removeEventListener('focus', refreshStorage); window.removeEventListener('beforeunload', beforeUnload);
      const connection = store.current; store.current = null; connection?.close();
      document.body.style.overflow = previousOverflow;
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [checkSession, refresh, refreshQuota]);
  useEffect(() => {
    if (!ready) return;
    const timeout = setTimeout(() => refresh(query).catch(() => setError('No se pudo buscar en la biblioteca.')), 200);
    return () => clearTimeout(timeout);
  }, [query, ready, refresh]);
  useEffect(() => {
    if (!confirmation) return;
    const previous = document.activeElement;
    panel.current?.querySelector('.hmd-confirm button')?.focus();
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, [confirmation]);
  function request(action) {
    if (busyRef.current) return;
    if (dirtyRef.current) setConfirmation({ text: 'Tienes cambios sin guardar. ¿Quieres descartarlos?', action });
    else action();
  }
  function focusBoundary(last = false) {
    const scope = confirmation ? panel.current?.querySelector('.hmd-confirm') : panel.current;
    if (!scope) return;
    const controls = [...scope.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), iframe, a[href], [tabindex="0"]')].filter(el => !el.classList.contains('hmd-focus-guard') && el.getClientRects().length);
    (last ? controls[controls.length - 1] : controls[0])?.focus();
  }
  function handleKey(event) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (confirmation) setConfirmation(null); else request(onClose); }
    if (event.key === 'Tab') {
      const scope = confirmation ? panel.current.querySelector('.hmd-confirm') : panel.current;
      const focusable = [...scope.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), iframe, a[href], [tabindex="0"]')].filter(el => !el.classList.contains('hmd-focus-guard') && el.getClientRects().length);
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); if (ready && !busy) save(); }
  }
  async function withStore(action) {
    if (!store.current || busyRef.current) return;
    busyRef.current = true; setBusy(true); setError(''); setNotice('');
    try { await checkSession(); await action(store.current); return true; }
    catch (cause) {
      if (['SESSION', 'ACCOUNT_CHANGED'].includes(cause.code)) { const connection = store.current; store.current = null; await connection?.close(); if (alive.current) { setReady(false); setRows([]); if (cause.code === 'ACCOUNT_CHANGED') { replaceDocument(EMPTY); } } }
      if (alive.current) setError(cause.message || 'No se pudo completar la operación. Tus cambios siguen en el editor.');
      return false;
    }
    finally { busyRef.current = false; if (alive.current) setBusy(false); }
  }
  function importYuque(documents) {
    return withStore(async connection => {
      const result = await connection.importDocuments(documents);
      if (!alive.current) return;
      setNotice(`${result.count} documentos importados en este navegador. Tu borrador se conservó.`);
      try { await refresh(query); await refreshQuota(); }
      catch { if (alive.current) setError('Los documentos se importaron, pero no se pudo actualizar la lista. Cierra y vuelve a abrir la biblioteca.'); }
    });
  }
  function save() {
    if (!draft.title.trim()) { setError('Escribe un título para guardar el documento.'); titleRef.current?.focus(); return; }
    withStore(async connection => {
      const result = await connection.save({ ...draft, expectedUpdatedAt: saved.updatedAt });
      if (!alive.current) return;
      setDraft(result); setSaved(result); setNotice('Documento guardado en este navegador.');
      await refresh(query); await refreshQuota();
    });
  }
  function select(id) { request(() => withStore(async connection => { const result = await connection.get(id); if (!result) throw new Error('Este documento ya no está disponible.'); replaceDocument(result); })); }
  function newDocument() { request(() => { replaceDocument({ ...EMPTY }); setNotice(''); setError(''); titleRef.current?.focus(); }); }
  function remove() {
    setConfirmation({ text: '¿Eliminar este documento de este navegador? Esta acción no se puede deshacer.', action: () => withStore(async connection => { await connection.remove(draft.id); replaceDocument({ ...EMPTY }); setNotice('Documento eliminado.'); await refresh(query); await refreshQuota(); }) });
  }
  async function importFile(file) {
    if (!file) return;
    if (!/\.(md|markdown|txt)$/i.test(file.name)) { setError('Elige un archivo .md, .markdown o .txt.'); return; }
    if (file.size > LIMIT) { setError('El documento supera el límite de 1 MB.'); return; }
    try {
      const content = await file.text();
      if (!alive.current) return;
      request(() => { replaceDocument({ ...EMPTY }); setDraft({ ...EMPTY, title: file.name.replace(/\.[^.]+$/, '').slice(0, 120), content }); setNotice('Archivo importado al editor. Pulsa Guardar para conservarlo.'); });
    } catch { setError('No se pudo leer el archivo.'); }
  }
  async function protect() {
    try {
      if (!navigator.storage?.persist) { setNotice('Este navegador no permite solicitar almacenamiento persistente. Exporta tus documentos como copia.'); return; }
      const granted = await navigator.storage.persist(); setPersistent(granted);
      setNotice(granted ? 'El navegador concedió almacenamiento persistente. Conserva también una copia exportada.' : 'El navegador no concedió persistencia. Puedes seguir guardando y exportar una copia.');
      await refreshQuota();
    } catch { setError('No se pudo solicitar protección del almacenamiento.'); }
  }
  const available = Number.isFinite(quota?.quota) && Number.isFinite(quota?.usage) ? Math.max(0, quota.quota - quota.usage) : undefined;
  const usedPercent = quota?.quota > 0 ? Math.min(100, quota.usage / quota.quota * 100) : 0;
  return createPortal(<div className="hmd-backdrop" onKeyDown={handleKey}>
    <section className="hmd-shell" role="dialog" aria-modal="true" aria-labelledby="hmd-title" tabIndex={-1} ref={panel}>
      <span tabIndex={0} className="hmd-focus-guard" onFocus={() => focusBoundary(true)} />
      <header className="hmd-header"><div className="hmd-brand"><span className="hmd-brand-icon"><svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true" focusable="false"><path d="M8.5 22C4.294 22 2 20.537 2 19.786v-2.327C3.535 18.413 5.835 19 8.5 19c.216 0 .426-.01.637-.018A8.5 8.5 0 0 1 9 17.5c0-.173.016-.342.026-.512q-.258.01-.526.012C4.532 17 2 15.52 2 14.5v-2.041C3.535 13.413 5.835 14 8.5 14c.441 0 .867-.022 1.286-.053a8.5 8.5 0 0 1 1.48-2.211C10.452 11.9 9.525 12 8.5 12 4.532 12 2 10.52 2 9.5V7.459C3.535 8.413 5.835 9 8.5 9s4.965-.588 6.5-1.541v1.916a8.5 8.5 0 0 1 2-.35V4.5C17 1.935 13.346 0 8.5 0S0 1.935 0 4.5v15.286C0 22.553 4.276 24 8.5 24a17.7 17.7 0 0 0 3.209-.29 8.5 8.5 0 0 1-1.471-1.808c-.541.058-1.111.098-1.739.098Zm0-20C12.468 2 15 3.48 15 4.5S12.468 7 8.5 7 2 5.52 2 4.5 4.532 2 8.5 2m9 9a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13m2.5 9h-5.5a1.5 1.5 0 0 1 0-3q.013 0 .025.003c-.008-.084-.025-.166-.025-.253a2.742 2.742 0 0 1 5.387-.739c.038-.002.074-.011.113-.011a2 2 0 1 1 0 4" /></svg></span><div><span className="hmd-eyebrow">TU CONOCIMIENTO · EN ESTE NAVEGADOR</span><h2 id="hmd-title">Biblioteca Markdown</h2></div></div><button type="button" className="hmd-icon-button" aria-label="Cerrar biblioteca" onClick={() => request(onClose)} disabled={busy}><X size={20} /></button></header>
      <div className="hmd-layout"><aside className="hmd-sidebar"><div className="hmd-sidebar-actions"><button type="button" className="hmd-primary" disabled={!ready || busy} onClick={newDocument}><Plus size={16} />Nuevo documento</button><button type="button" className="hmd-icon-button" title="Importar Markdown" aria-label="Importar Markdown" disabled={!ready || busy} onClick={() => fileInput.current?.click()}><Upload size={17} /></button><input hidden ref={fileInput} type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" onChange={event => { importFile(event.target.files?.[0]); event.target.value = ''; }} /></div>
        <label className="hmd-search"><Search size={16} /><input type="search" aria-label="Buscar documentos" placeholder="Buscar por contenido…" value={query} maxLength={500} disabled={!ready} onChange={event => setQuery(event.target.value)} /></label><p className="hmd-search-hint">Similitud vectorial de palabras · hasta 100 resultados.</p>
        <div className="hmd-list-heading"><span>DOCUMENTOS</span><span>{stats.count}</span></div><div className="hmd-document-list" aria-label="Documentos guardados" aria-busy={searching}>{!ready && !error ? <p className="hmd-empty">Preparando tu biblioteca local…</p> : ready && rows.length === 0 ? <div className="hmd-empty"><FileText size={26} /><p>{query ? 'No hay coincidencias. Prueba otras palabras.' : 'Tu próxima idea empieza aquí.'}</p><small>{query ? '' : 'Crea un documento o importa un archivo Markdown.'}</small></div> : rows.map(row => <button type="button" key={row.id} className={`hmd-document ${draft.id === row.id ? 'is-active' : ''}`} aria-current={draft.id === row.id ? 'true' : undefined} disabled={busy} onClick={() => select(row.id)}><FileText size={17} /><span><strong>{row.title}</strong><small>{bytes(row.byteSize)} · {new Date(row.updatedAt).toLocaleDateString('es')}</small></span></button>)}</div>
        <div className="hmd-storage"><div className="hmd-storage-title"><HardDrive size={16} /><strong>Espacio de este navegador</strong></div><div className="hmd-storage-values"><span>Disponible estimado</span><strong>{bytes(available)}</strong></div>{quota?.quota > 0 && <div className="hmd-meter" role="meter" aria-label="Almacenamiento del sitio" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(usedPercent)}><span style={{ width: `${usedPercent}%` }} /></div>}<p>{quota ? `${bytes(quota.usage)} usados de ${bytes(quota.quota)} para todo este sitio.` : quotaMessage}</p><p>Documentos de tu cuenta: {bytes(stats.documentBytes)}. La base de datos ocupa espacio adicional.</p><button type="button" className="hmd-text-button" onClick={protect} disabled={!navigator.storage?.persist}><ShieldCheck size={14} />{persistent ? 'Almacenamiento persistente' : 'Proteger almacenamiento'}</button><button type="button" className="hmd-text-button" onClick={refreshQuota}>Actualizar espacio</button></div>
      </aside><main className={`hmd-workspace hmd-view-${view}`}>
        <div className="hmd-toolbar"><div className="hmd-tabs" role="group" aria-label="Vista del editor">{[['edit', 'Editor'], ['split', 'Dividida'], ['preview', 'Vista previa']].map(([id, label]) => <button type="button" key={id} aria-pressed={view === id} onClick={() => setView(id)}>{label}</button>)}</div><span className="hmd-draft-status">{dirty ? 'Cambios sin guardar' : draft.id ? 'Guardado' : 'Nuevo documento'}</span><button type="button" className="hmd-primary" disabled={!ready || busy} onClick={save}><Save size={15} />{busy ? 'Procesando…' : 'Guardar'}</button></div>
        {error && <div className="hmd-message is-error" role="alert">{error}</div>}{notice && <div className="hmd-message" role="status"><Check size={15} />{notice}</div>}
        <div className="hmd-title-row"><input ref={titleRef} aria-label="Título del documento" placeholder="Título del documento" value={draft.title} maxLength={120} disabled={!ready || busy} onChange={event => setDraft(value => ({ ...value, title: event.target.value }))} /><div className="hmd-document-actions"><button type="button" className="hmd-icon-button" aria-label="Exportar documento Markdown" title="Exportar Markdown" disabled={!draft.content} onClick={() => download(draft.content, `${(draft.title || 'documento').replace(/[^\p{L}\p{N}\-_ ]/gu, '').trim().slice(0, 100) || 'documento'}.md`)}><Download size={17} /></button><button type="button" className="hmd-icon-button" aria-label="Eliminar documento" title="Eliminar documento" disabled={!ready || busy || !draft.id} onClick={remove}><Trash2 size={17} /></button></div></div>
        <YuqueImport ready={ready} disabled={!ready || busy} onImport={importYuque} />
        <MarkdownFontPicker disabled={!ready || busy} ownerId={ready ? owner.current : null} onChange={setTypography} />
        <MarkdownMathTools disabled={!ready || busy} ready={ready} documentKey={documentEpoch} onInsert={insertMathText} />
        <MarkdownEditingTools content={draft.content} title={draft.title} documentKey={documentEpoch} disabled={!ready || busy} editorRef={editorRef} onChange={editContent} onReplace={applyCorrections} onImport={importConverted} onGoToLine={goToLine} onRevealEditor={() => setView(value => value === 'preview' ? 'edit' : value)} />
        <MarkdownHighlightTools content={draft.content} documentKey={documentEpoch} disabled={!ready || busy} editorRef={editorRef} onChange={setHighlight} onRevealEditor={() => setView(value => value === 'preview' ? 'edit' : value)} />
        <div className="hmd-editor-grid"><div className="hmd-source"><div className="hmd-pane-label">MARKDOWN</div><HighlightedMarkdownEditor editorRef={editorRef} style={{ fontFamily: `${typography.family}, "HashcodMathSymbols"`, fontSize: MARKDOWN_FONT_SIZES[typography.scale] }} settings={highlight} documentKey={documentEpoch} placeholder={'# Escribe tu primera idea\n\nGuarda notas, documentación y listas.\n\n- [ ] Un nuevo comienzo'} value={draft.content} disabled={!ready || busy} onChange={event => editContent(event.target.value)} /></div><div className="hmd-preview"><div className="hmd-pane-label">VISTA PREVIA</div><MarkdownPreviewFind query={highlight.query} caseSensitive={highlight.caseSensitive} content={draft.content} className={`hmd-preview-content hmd-prose hmd-prose-neutral hmd-prose-${typography.scale}`} style={{ fontFamily: `${typography.family}, "HashcodMathSymbols"` }}>{draft.content ? <Markdown content={draft.content} /> : <div className="hmd-preview-empty"><FileText size={32} /><h3>Una página en blanco,<br />muchas posibilidades.</h3><p>Escribe en Markdown y mira el resultado aquí.</p></div>}</MarkdownPreviewFind></div></div>
        <footer className="hmd-footer"><span>{bytes(new TextEncoder().encode(draft.content).length)} / 1 MB por documento</span><span>Guardado local · Sin sincronización entre navegadores</span></footer>
      </main></div>
      <div className="hmd-local-note">Tus documentos pertenecen a esta cuenta en este navegador y perfil. Borrar los datos del sitio puede eliminarlos. Exporta una copia para moverlos a otro equipo.</div>
      <span tabIndex={0} className="hmd-focus-guard" onFocus={() => focusBoundary()} />
      {confirmation && <div className="hmd-confirm" role="alertdialog" aria-modal="true" aria-labelledby="hmd-confirm-title"><div><h3 id="hmd-confirm-title">{confirmation.text}</h3><div><button type="button" onClick={() => setConfirmation(null)}>Cancelar</button><button type="button" className="hmd-primary" onClick={() => { const action = confirmation.action; setConfirmation(null); action(); }}>Confirmar</button></div></div></div>}
    </section></div>, document.body);
}

