import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import QRCode from 'qrcode';
import HashcodSendIcon from './HashcodSendIcon';
import { Progress } from './animate-ui/progress-radix';
import { API, MAX_FILES, MAX_FILE, MAX_TOTAL, UploadAborted, uploadPackage, deletePackage, filesFromDrop, filesFromInput } from './hashcod-send/upload.js';
import CodeViewer from './hashcod-send/CodeViewer.tsx';
import MarkdownViewer, { MARKDOWN_VIEW_MAX } from './hashcod-send/MarkdownViewer.tsx';
import PdfViewer from './hashcod-send/PdfViewer.tsx';
import { CodeViewIcon, PdfViewIcon } from './hashcod-send/icons.tsx';
import { NoteButton, NotePreview, NoteEditor, NoteReader, noteSeen } from './hashcod-send/notes.tsx';
import './tokenization.css';
import './hashcod-send-tool.css';

// Hashcod Send (Toolbook circle 18): send files from one device to another through the platform.
// The sender uploads a package and gets a code like K7Q-4MP; on any other device inside the platform,
// typing that code (or opening the link / scanning the QR) shows the package's files: image tiles,
// inline video/audio, a code viewer for source/data files and a PDF viewer.
// Backend: /api/hashcod-send (hashcod-send-api.php). Large files travel as resumable 8 MiB chunks
// (hashcod-send/upload.js). Packages expire after 24 hours.
// UI patterns: Watermelon UI (MIT) upload alert with progress (alert-7), copy → check (button-34), link
// field with attached copy (button-15), joined segmented code (split-to-edit); Animate UI Progress;
// assistant-ui's received-attachments layout (image tiles with a name/size swatch, document rows);
// Control UI's Prism code highlighting in the code viewer.
const CODE_LEN = 6;
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const PREVIEW_IMAGE_LIMIT = 60;
const RECENT_KEY = 'hashcod-send-recent-v1';
// Lives in its own tiny module so the start screen can read #hashcod-send links without loading this tool.
import { SEND_LINK_PARAM } from './hashcod-send/link-param.js';
export { SEND_LINK_PARAM };

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, bytes | 0)} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024, unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

function timeLeft(expiresAt, now) {
  const seconds = Math.max(0, Math.round(expiresAt - now / 1000));
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60);
  return h > 0 ? `${h} h ${m} min` : `${m} min`;
}

function extensionOf(name) {
  const match = /\.([A-Za-z0-9]{1,5})$/.exec(name || '');
  return match ? match[1].toUpperCase() : 'ARCH';
}

function cleanCode(raw) {
  return String(raw || '').toUpperCase().split('').filter(c => ALPHABET.includes(c)).join('').slice(0, CODE_LEN);
}

function deviceLabel() {
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) return 'Android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iPhone / iPad';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Mac OS X/i.test(ua)) return 'Mac';
  if (/CrOS/i.test(ua)) return 'ChromeOS';
  if (/Linux/i.test(ua)) return 'Linux';
  return 'Navegador';
}

// mode: 'inline' (browser-rendered preview), 'text' (code viewer source) or 'attachment' (download).
function fileUrl(code, index, mode) {
  const disposition = mode === true ? 'inline' : mode === false ? 'attachment' : mode;
  return `${API}?action=file&code=${encodeURIComponent(code)}&index=${index}&disposition=${disposition}`;
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds < 60) return `${Math.ceil(seconds)} s`;
  const m = Math.floor(seconds / 60);
  return m < 60 ? `${m} min ${Math.round(seconds % 60)} s` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

function shareLink(code) {
  return `${window.location.origin}/#${SEND_LINK_PARAM}=${cleanCode(code)}`;
}

async function api(url: string, options?: RequestInit) {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) {
    const error: Error & { status?: number; code?: any } = new Error(data.error || 'No se pudo conectar con la plataforma.');
    error.status = response.status;
    error.code = data.code;
    throw error;
  }
  return data;
}

function readRecent() {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    const now = Date.now() / 1000;
    return Array.isArray(list) ? list.filter(item => item && typeof item.code === 'string' && item.expiresAt > now).slice(0, 8) : [];
  } catch { return []; }
}
function writeRecent(list) {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 8))); } catch { /* storage unavailable */ }
}

function useNow(intervalMs = 30000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), intervalMs); return () => clearInterval(id); }, [intervalMs]);
  return now;
}

// ---- small pieces ----------------------------------------------------------------------------------

function CopyButton({ text, label = 'Copiar', className = '' }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); } catch {
      const area = Object.assign(document.createElement('textarea'), { value: text });
      document.body.appendChild(area); area.select(); document.execCommand('copy'); area.remove();
    }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1800);
  };
  return <button type="button" className={`hsd-copy ${className}`} data-copied={copied} onClick={copy} aria-label={copied ? 'Copiado' : label}>
    <span className="hsd-copy-icons" aria-hidden="true">
      <svg className="hsd-copy-check" viewBox="0 0 24 24"><path d="m5 12.5 4.2 4.2L19 7" /></svg>
      <svg className="hsd-copy-glyph" viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2.5" /><path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8" /></svg>
    </span>
    <span>{copied ? 'Copiado' : label}</span>
  </button>;
}

function FileMark({ name, type }) {
  const kind = type?.startsWith('image/') ? 'image' : type?.startsWith('video/') ? 'video' : type?.startsWith('audio/') ? 'audio' : type === 'application/pdf' ? 'pdf' : 'file';
  return <span className="hsd-mark" data-kind={kind} aria-hidden="true">{extensionOf(name)}</span>;
}

function CodeDisplay({ code }) {
  const chars = cleanCode(code).split('');
  return <div className="hsd-code" role="img" aria-label={`Código ${chars.join(' ')}`}>
    {chars.map((c, i) => <React.Fragment key={i}>{i === 3 && <span className="hsd-code-gap" aria-hidden="true" />}<span className="hsd-code-cell">{c}</span></React.Fragment>)}
  </div>;
}

function ProgressBar({ value, label }) {
  return <Progress value={Math.max(0, Math.min(100, value))} aria-label={label} className="hsd-anim-progress" />;
}

// ---- send ------------------------------------------------------------------------------------------

const isMarkdownName = name => typeof name === 'string' && /\.(md|markdown)$/i.test(name);
const markdownPackage = pkg => Array.isArray(pkg?.files) && pkg.files.length > 0 && pkg.files.every(f => isMarkdownName(f.name));

function SendPanel({ onShowCode, markdownOnly=false, initialFile=null }) {
  const [files, setFiles] = useState(() => markdownOnly && initialFile instanceof File && isMarkdownName(initialFile.name) && initialFile.size<=MAX_FILE ? [{ id:'editor-markdown',file:initialFile,path:'',previewUrl:'' }] : []);
  const [localPreview,setLocalPreview]=useState(null);
  const [note, setNote] = useState('');
  const [dragging, setDragging] = useState(false);
  const [phase, setPhase] = useState('pick'); // pick | uploading
  const [error, setError] = useState('');
  const [progress, setProgress] = useState({ sent: 0, total: 0, index: 0, retrying: false, rate: 0 });
  const controllerRef = useRef(null);
  const samples = useRef([]);

  const filesRef = useRef(files);
  filesRef.current = files;
  useEffect(() => () => filesRef.current.forEach(f => f.previewUrl && URL.revokeObjectURL(f.previewUrl)), []);

  const total = files.reduce((sum, f) => sum + f.file.size, 0);
  const folders = new Set(files.map(f => f.path.split('/')[0]).filter(Boolean)).size;

  const addItems = useCallback(items => {
    const next = [...filesRef.current];
    const rejected = [];
    let size = next.reduce((sum, f) => sum + f.file.size, 0);
    let previews = next.filter(f => f.previewUrl).length;
    for (const { file, path } of items) {
      if(markdownOnly&&!isMarkdownName(file.name)){rejected.push('solo se admiten documentos .md y .markdown');continue;}
      if (next.length >= MAX_FILES) { rejected.push(`máximo ${MAX_FILES} archivos por paquete`); break; }
      if (file.size > MAX_FILE) { rejected.push(`«${file.name}» supera 2 GB`); continue; }
      if (next.some(f => f.file.name === file.name && f.path === path && f.file.size === file.size && f.file.lastModified === file.lastModified)) continue;
      if (size + file.size > MAX_TOTAL) { rejected.push(`«${file.name}» haría pasar el paquete de 5 GB`); continue; }
      size += file.size;
      const preview = file.type.startsWith('image/') && previews < PREVIEW_IMAGE_LIMIT;
      if (preview) previews += 1;
      next.push({ id: `${path}/${file.name}-${file.size}-${file.lastModified}-${Math.random().toString(36).slice(2, 7)}`, file, path: path || '', previewUrl: preview ? URL.createObjectURL(file) : '' });
    }
    setError(rejected.length ? `No se agregó: ${[...new Set(rejected)].slice(0, 4).join(', ')}.` : '');
    setFiles(next);
  }, [markdownOnly]);

  // Paste files straight into the panel (screenshots, copied files).
  useEffect(() => {
    if (phase !== 'pick') return undefined;
    const onPaste = event => { if (event.clipboardData?.files?.length) { event.preventDefault(); addItems(filesFromInput(event.clipboardData.files)); } };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [phase, addItems]);

  const removeFile = id => setFiles(current => {
    const gone = current.find(f => f.id === id);
    if (gone?.previewUrl) URL.revokeObjectURL(gone.previewUrl);
    return current.filter(f => f.id !== id);
  });
  const clearAll = () => { files.forEach(f => f.previewUrl && URL.revokeObjectURL(f.previewUrl)); setFiles([]); setError(''); };

  async function send() {
    if (!files.length || controllerRef.current) return;
    if(markdownOnly&&!files.every(f=>isMarkdownName(f.file.name))){setError('Solo se admiten documentos Markdown.');return;}
    const controller: Record<string, any> = {};
    controllerRef.current = controller;
    samples.current = [];
    setError(''); setPhase('uploading');
    setProgress({ sent: 0, total, index: 0, retrying: false, rate: 0 });
    try {
      const result = await uploadPackage({
        items: files.map(f => ({ file: f.file, path: f.path })), note, device: deviceLabel(), controller,
        onProgress: ({ sent, index, retrying }) => {
          const now = performance.now();
          const list = samples.current;
          list.push([now, sent]);
          while (list.length > 2 && now - list[0][0] > 6000) list.shift();
          const [t0, s0] = list[0];
          const rate = now - t0 > 500 ? ((sent - s0) / (now - t0)) * 1000 : 0;
          setProgress({ sent, total, index, retrying, rate });
        },
      });
      const entry = { code: result.code, ownerToken: result.ownerToken, expiresAt: result.expiresAt, count: files.length, totalBytes: total, names: files.slice(0, 3).map(f => f.file.name), markdownOnly:files.every(f=>isMarkdownName(f.file.name)) };
      writeRecent([entry, ...readRecent().filter(r => r.code !== entry.code)]);
      files.forEach(f => f.previewUrl && URL.revokeObjectURL(f.previewUrl));
      setFiles([]); setNote(''); setPhase('pick');
      // El código se copia solo al terminar. Algunos navegadores (Firefox, Safari) piden un clic para escribir en el
      // portapapeles; si lo rechazan, la tarjeta lo dice y queda el botón «Copiar código».
      let copied = false;
      try { await navigator.clipboard.writeText(result.code); copied = true; } catch { copied = false; }
      if (result.savedToNotes) window.dispatchEvent(new CustomEvent('hashcod:notes-changed'));
      onShowCode({ ...entry, package: result.package, copied, savedToNotes: result.savedToNotes, notesReason: result.notesReason });
    } catch (e) {
      if (controller.created) deletePackage(controller.created.code, controller.created.ownerToken).catch(() => {});
      setPhase('pick');
      setError(e instanceof UploadAborted || e?.aborted ? '' : (e?.message || 'No se pudo enviar el paquete.'));
    } finally {
      controllerRef.current = null;
    }
  }

  const percent = progress.total ? (progress.sent / progress.total) * 100 : (phase === 'uploading' ? 100 : 0);

  if (phase === 'uploading') {
    const current = files[progress.index];
    const remaining = progress.rate > 0 ? (progress.total - progress.sent) / progress.rate : 0;
    return <div className="hsd-pane">
      <div className="hsd-upload" role="status" aria-live="polite">
        <span className="hsd-upload-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 15V4m0 0L7.5 8.5M12 4l4.5 4.5M5 15v3.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V15" /></svg></span>
        <div className="hsd-upload-body">
          <p className="hsd-upload-title">Subiendo {files.length === 1 ? `«${current?.file.name || ''}»` : `${files.length} archivos`}</p>
          <p className="hsd-upload-sub">{progress.retrying
            ? 'Se cortó la conexión. Reintentando desde donde quedó…'
            : files.length > 1 ? `Archivo ${progress.index + 1} de ${files.length}: ${current?.path ? current.path + '/' : ''}${current?.file.name || ''}` : 'Los archivos grandes se envían por partes y se reanudan si se corta la conexión.'}</p>
          <ProgressBar value={percent} label="Progreso del envío" />
          <div className="hsd-upload-meta">
            <span>{formatBytes(progress.sent)} de {formatBytes(progress.total)}</span>
            <span>{progress.rate > 0 ? `${formatBytes(progress.rate)}/s${remaining > 1 ? `, faltan ${formatDuration(remaining)}` : ''}` : `${Math.round(percent)} %`}</span>
          </div>
          <div className="hsd-upload-actions"><button type="button" className="hsd-ghost" onClick={() => controllerRef.current?.abort?.()}>Cancelar</button></div>
        </div>
      </div>
    </div>;
  }

  return <div className="hsd-pane">
    <div className="hsd-drop" data-dragging={dragging} data-compact={files.length > 0}
      onDragEnter={e => { e.preventDefault(); setDragging(true); }} onDragOver={e => { e.preventDefault(); setDragging(true); }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }}
      onDrop={async e => { e.preventDefault(); setDragging(false); addItems(await filesFromDrop(e.dataTransfer)); }}>
      <span className="hsd-drop-icon" aria-hidden="true"><HashcodSendIcon /></span>
      <span className="hsd-drop-text">
        <span className="hsd-drop-title">{files.length ? 'Agregar más' : markdownOnly ? 'Arrastra documentos Markdown aquí' : 'Arrastra archivos o carpetas aquí'}</span>
        {!files.length && <span className="hsd-drop-sub">{markdownOnly?'Solo archivos .md y .markdown.':'Cualquier tipo de archivo:'} Hasta {MAX_FILES} por paquete, 2 GB cada uno y 5 GB en total. También puedes pegarlos.</span>}
      </span>
      <span className="hsd-drop-buttons">
        <label className="htk-button hsd-pick">
          <input type="file" multiple accept={markdownOnly?".md,.markdown":undefined} className="htk-sr-only" onChange={e => { addItems(filesFromInput(e.target.files)); e.target.value = ''; }} />
          Elegir archivos
        </label>
        <label className="htk-button hsd-pick">
          <input type="file" multiple webkitdirectory="" directory="" className="htk-sr-only" onChange={e => { addItems(filesFromInput(e.target.files)); e.target.value = ''; }} />
          Elegir carpeta
        </label>
      </span>
    </div>

    {files.length > 0 && <>
      <ul className="hsd-list" aria-label="Archivos del paquete">
        <AnimatePresence initial={false}>
          {files.map(f => <motion.li key={f.id} layout={files.length <= 40} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: .16 }} className="hsd-row">
            {f.previewUrl ? <img className="hsd-thumb" src={f.previewUrl} alt="" /> : <FileMark name={f.file.name} type={f.file.type} />}
            <span className="hsd-row-text"><span className="hsd-row-name">{f.file.name}</span><span className="hsd-row-size">{f.path ? `${f.path}, ` : ''}{formatBytes(f.file.size)}</span></span>
            {markdownOnly&&<button type="button" className="hsd-view-btn" disabled={f.file.size>MARKDOWN_VIEW_MAX} onClick={()=>setLocalPreview(f.file)} aria-label={'Visualizar '+f.file.name}><CodeViewIcon/><span>Visualizar</span></button>}
            <button type="button" className="hsd-icon-btn" onClick={() => removeFile(f.id)} aria-label={`Quitar ${f.file.name}`}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
            </button>
          </motion.li>)}
        </AnimatePresence>
      </ul>
      <div className="hsd-summary">
        <span>{files.length} {files.length === 1 ? 'archivo' : 'archivos'}{folders ? ` en ${folders} ${folders === 1 ? 'carpeta' : 'carpetas'}` : ''}</span>
        <span>{formatBytes(total)} de 5 GB<button type="button" className="hsd-link-btn" onClick={clearAll}>Quitar todo</button></span>
      </div>
      <label className="hsd-field"><span>Mensaje para quien recibe (opcional)</span>
        <input type="text" value={note} maxLength={280} onChange={e => setNote(e.target.value)} placeholder={markdownOnly?"Por ejemplo: documentación del proyecto":"Por ejemplo: fotos del viaje"} />
      </label>
    </>}

    {error && <p className="hsd-alert" role="alert">{error}</p>}

    <div className="hsd-actions">
      <button type="button" className="htk-button htk-button--primary hsd-primary" disabled={!files.length} onClick={send}>
        Enviar y obtener código
      </button>
    </div>
    {localPreview&&<MarkdownViewer file={localPreview} sourceFile={localPreview} onClose={()=>setLocalPreview(null)}/>}
  </div>;
}

function noteOf(pkg) {
  return { note: pkg?.note || '', revision: pkg?.noteRevision || 0, updatedAt: pkg?.noteUpdatedAt || 0 };
}

// Qué pasó solo al terminar la subida: copia al portapapeles y guardado en Notas › Códigos. Cada paso dice la verdad:
// si el navegador no dejó copiar o no hay sesión de cuenta, se indica en lugar de marcarlo como hecho.
function AutoSteps({ entry }) {
  if (entry.copied === undefined) return null;
  const openNotes = () => window.dispatchEvent(new CustomEvent('hashcod:open-notes', { cancelable: true }));
  return <ul className="hsd-auto" aria-label="Qué se hizo automáticamente">
    <li data-ok={entry.copied ? 'true' : 'false'}>
      <span className="hsd-auto-dot" aria-hidden="true">{entry.copied ? <svg viewBox="0 0 24 24"><path d="m6 12.5 4 4 8-9" /></svg> : <svg viewBox="0 0 24 24"><path d="M12 7v6m0 4v.01" /></svg>}</span>
      {entry.copied ? 'Código copiado al portapapeles' : 'Tu navegador no dejó copiarlo solo: pulsa «Copiar código»'}
    </li>
    <li data-ok={entry.savedToNotes ? 'true' : 'false'}>
      <span className="hsd-auto-dot" aria-hidden="true">{entry.savedToNotes ? <svg viewBox="0 0 24 24"><path d="m6 12.5 4 4 8-9" /></svg> : <svg viewBox="0 0 24 24"><path d="M12 7v6m0 4v.01" /></svg>}</span>
      {entry.savedToNotes
        ? <>Guardado en <button type="button" className="hsd-auto-link" onClick={openNotes}>Notas › Códigos</button>, solo lo ve tu cuenta</>
        : entry.notesReason === 'signin'
          ? 'No se guardó en Notas: inicia sesión con tu cuenta para guardar tus códigos'
          : 'Notas no respondió y no se guardó; tu código sigue aquí, en esta tarjeta'}
    </li>
  </ul>;
}

function SentCard({ entry, onBack }) {
  const [qr, setQr] = useState('');
  const [status, setStatus] = useState({ downloads: 0, gone: false });
  const [note, setNote] = useState(() => noteOf(entry.package));
  const [editingNote, setEditingNote] = useState(false);
  const editingRef = useRef(false);
  editingRef.current = editingNote;
  const [deleting, setDeleting] = useState(false);
  const now = useNow(30000);
  const link = shareLink(entry.code);

  useEffect(() => {
    let live = true;
    QRCode.toDataURL(link, { width: 176, margin: 1, color: { dark: '#202020', light: '#ffffff' } }).then(src => { if (live) setQr(src); }).catch(() => {});
    return () => { live = false; };
  }, [link]);

  useEffect(() => {
    let live = true;
    const poll = async () => {
      try {
        const data = await api(`${API}?action=status&code=${encodeURIComponent(entry.code)}&ownerToken=${encodeURIComponent(entry.ownerToken)}`);
        if (!live) return;
        setStatus({ downloads: data.downloads || 0, gone: !!data.gone });
        // Another tab may have edited the note; never overwrite it under an open editor.
        if (data.package && !editingRef.current) setNote(noteOf(data.package));
      } catch { /* next poll retries */ }
    };
    poll();
    const id = setInterval(poll, 8000);
    return () => { live = false; clearInterval(id); };
  }, [entry.code, entry.ownerToken]);

  async function remove() {
    setDeleting(true);
    try { await deletePackage(entry.code, entry.ownerToken); } catch { /* already gone */ }
    writeRecent(readRecent().filter(r => r.code !== entry.code));
    onBack();
  }

  if (status.gone) return <div className="hsd-pane hsd-center">
    <p className="hsd-empty-title">Este paquete ya no existe</p>
    <p className="hsd-muted">Venció o fue eliminado.</p>
    <button type="button" className="htk-button" onClick={onBack}>Enviar otro paquete</button>
  </div>;

  return <div className="hsd-pane">
    <div className="hsd-sent">
      <div className="hsd-sent-main">
        <p className="hsd-sent-label">Código del paquete</p>
        <CodeDisplay code={entry.code} />
        <div className="hsd-sent-copy"><CopyButton text={entry.code} label="Copiar código" /></div>
        <AutoSteps entry={entry} />
        <p className="hsd-muted">En el otro dispositivo, abre Enviar archivos en la Toolbook, toca Recibir y escribe este código. Vence en {timeLeft(entry.expiresAt, now)}.</p>
        <div className="hsd-link"><span className="hsd-link-text">{link}</span><CopyButton text={link} label="Copiar enlace" className="hsd-copy--solid" /></div>
      </div>
      <figure className="hsd-qr">
        {qr ? <img src={qr} width="176" height="176" alt={`Código QR del enlace al paquete ${entry.code}`} /> : <span className="hsd-qr-ph" aria-hidden="true" />}
        <figcaption>Escanéalo con el teléfono</figcaption>
      </figure>
    </div>
    <div className="hsd-note-row">
      {note.note
        ? <NotePreview note={note.note} updatedAt={note.updatedAt} onOpen={() => setEditingNote(true)} />
        : <p className="hsd-muted hsd-note-empty">Agrega una nota con instrucciones o contexto. Quien reciba el paquete la verá, y puedes cambiarla después.</p>}
      <NoteButton label={note.note ? 'Editar nota' : 'Agregar nota'} onClick={() => setEditingNote(true)} />
    </div>
    {editingNote && <NoteEditor entry={entry} initialNote={note.note} initialRevision={note.revision}
      onSaved={data => setNote({ note: data.note, revision: data.noteRevision, updatedAt: data.noteUpdatedAt })} onClose={() => setEditingNote(false)} />}
    <div className="hsd-stats">
      <div><strong>{entry.count}</strong><span>{entry.count === 1 ? 'archivo' : 'archivos'}</span></div>
      <div><strong>{formatBytes(entry.totalBytes)}</strong><span>en total</span></div>
      <div><strong>{status.downloads}</strong><span>{status.downloads === 1 ? 'descarga' : 'descargas'}</span></div>
    </div>
    <div className="hsd-actions hsd-actions--split">
      <button type="button" className="htk-button hsd-danger" disabled={deleting} onClick={remove}>{deleting ? 'Eliminando…' : 'Eliminar paquete'}</button>
      <button type="button" className="htk-button htk-button--primary" onClick={onBack}>Enviar otro paquete</button>
    </div>
  </div>;
}

// ---- receive ---------------------------------------------------------------------------------------

function CodeInput({ value, onChange, onSubmit, disabled }) {
  const refs = useRef([]);
  const chars = Array.from({ length: CODE_LEN }, (_, i) => value[i] || '');
  const setAt = (index, raw) => {
    const incoming = cleanCode(raw);
    if (incoming.length > 1) {
      const next = cleanCode(value.slice(0, index) + incoming);
      onChange(next);
      refs.current[Math.min(next.length, CODE_LEN - 1)]?.focus();
      return;
    }
    const arr = chars.slice();
    arr[index] = incoming;
    const next = arr.join('').slice(0, CODE_LEN);
    onChange(next);
    if (incoming && index < CODE_LEN - 1) refs.current[index + 1]?.focus();
  };
  const onKeyDown = (index, event) => {
    if (event.key === 'Backspace' && !chars[index] && index > 0) { event.preventDefault(); refs.current[index - 1]?.focus(); onChange(value.slice(0, index - 1)); }
    else if (event.key === 'ArrowLeft' && index > 0) refs.current[index - 1]?.focus();
    else if (event.key === 'ArrowRight' && index < CODE_LEN - 1) refs.current[index + 1]?.focus();
    else if (event.key === 'Enter') onSubmit();
  };
  return <div className="hsd-code hsd-code--input" role="group" aria-label="Código del paquete">
    {chars.map((c, i) => <React.Fragment key={i}>{i === 3 && <span className="hsd-code-gap" aria-hidden="true">-</span>}
      <input ref={el => { refs.current[i] = el; }} className="hsd-code-cell" value={c} disabled={disabled}
        inputMode="text" autoCapitalize="characters" autoCorrect="off" autoComplete="off" spellCheck={false} maxLength={CODE_LEN}
        aria-label={`Carácter ${i + 1} de ${CODE_LEN}`} autoFocus={i === 0}
        onChange={e => setAt(i, e.target.value)} onKeyDown={e => onKeyDown(i, e)} onFocus={e => e.target.select()}
        onPaste={e => { e.preventDefault(); setAt(i, e.clipboardData.getData('text')); }} />
    </React.Fragment>)}
  </div>;
}

// Inline media preview inside the package view (images, video, audio). Code and PDF files open in
// their own full-height viewers instead.
function Preview({ code, file, onClose }) {
  const src = fileUrl(code, file.index, 'inline');
  const ref = useRef(null);
  const reduce = useReducedMotion();
  useEffect(() => { ref.current?.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' }); }, [file.index, reduce]);
  let body;
  if (file.viewer === 'image') body = <img className="hsd-preview-media" src={src} alt={file.name} />;
  else if (file.viewer === 'video') body = <video className="hsd-preview-media" src={src} controls playsInline />;
  else body = <audio className="hsd-preview-audio" src={src} controls />;
  return <div ref={ref} className="hsd-preview" role="region" aria-label={`Vista previa de ${file.name}`}>
    <div className="hsd-preview-bar">
      <span className="hsd-row-name">{file.name}</span>
      <div className="hsd-preview-actions">
        <a className="htk-button" href={fileUrl(code, file.index, 'attachment')} download={file.name}>Descargar</a>
        <button type="button" className="htk-button" onClick={onClose}>Cerrar vista previa</button>
      </div>
    </div>
    <div className="hsd-preview-body">{body}</div>
  </div>;
}

function ViewerButton({ file, onOpen }) {
  if (file.viewer==='code'&&isMarkdownName(file.name)) return <button type="button" className="hsd-view-btn" disabled={!file.uploaded} onClick={()=>onOpen(file)} aria-label={'Visualizar '+file.name} title="Visualizar documento Markdown"><CodeViewIcon/><span>Visualizar</span></button>;
  if (file.viewer === 'code') return <button type="button" className="hsd-view-btn" disabled={!file.uploaded} onClick={() => onOpen(file)} aria-label={`Ver código de ${file.name}`} title="Ver código">
    <CodeViewIcon /><span>Ver código</span>
  </button>;
  if (file.viewer === 'pdf') return <button type="button" className="hsd-view-btn hsd-view-btn--pdf" disabled={!file.uploaded} onClick={() => onOpen(file)} aria-label={`Ver PDF ${file.name}`} title="Ver PDF">
    <PdfViewIcon /><span>Ver PDF</span>
  </button>;
  if (file.viewer === 'video' || file.viewer === 'audio') return <button type="button" className="hsd-view-btn" disabled={!file.uploaded} onClick={() => onOpen(file)} aria-label={`Reproducir ${file.name}`} title="Reproducir">
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M8 5.5v13l10.5-6.5z" /></svg><span>Reproducir</span>
  </button>;
  return null;
}

function ReceivePanel({ initialCode, markdownOnly=false }) {
  const [code, setCode] = useState(cleanCode(initialCode));
  const [state, setState] = useState({ status: 'idle', error: '', pkg: null });
  const [preview, setPreview] = useState(null);
  const [viewer, setViewer] = useState(null);
  const [readingNote, setReadingNote] = useState(false);
  const [seenNote, setSeenNote] = useState(0);
  const now = useNow(30000);
  const openedCode = state.pkg?.code;
  const openFile = useCallback(file => {
    if (file.viewer === 'code' || file.viewer === 'pdf') setViewer(file);
    else setPreview(file);
  }, []);

  const shownCode = useRef('');
  // silent: the background refresh while the sender is still uploading (no loading state, no reset).
  const open = useCallback(async (value = code, silent = false) => {
    const clean = cleanCode(value);
    if (clean.length !== CODE_LEN) { setState({ status: 'error', error: `El código tiene ${CODE_LEN} caracteres.`, pkg: null }); return; }
    if (!silent) setState(s => ({ ...s, status: 'loading', error: '' }));
    try {
      const data = await api(`${API}?action=open&code=${clean}`);
      if(markdownOnly&&!markdownPackage(data.package)){shownCode.current='';setPreview(null);setViewer(null);setReadingNote(false);setState({status:'error',error:'Este paquete incluye archivos que no son Markdown. Ábrelo en Enviar archivos del Toolbook.',pkg:null});return;}
      if (shownCode.current !== data.package.code) { setPreview(null); setViewer(null); setReadingNote(false); setSeenNote(noteSeen(data.package.code)); }
      shownCode.current = data.package.code;
      setState({ status: 'ready', error: '', pkg: data.package });
      const only=data.package.files.length===1?data.package.files[0]:null;
      if(!silent&&markdownOnly&&only?.uploaded&&only.viewer==='code'&&isMarkdownName(only.name))setViewer(only);
    } catch (e) {
      if (silent && e?.status !== 404) return;
      shownCode.current = '';
      setPreview(null); setViewer(null); setReadingNote(false);
      setState({ status: 'error', error: e?.message || 'No se pudo abrir el paquete.', pkg: null });
    }
  }, [code,markdownOnly]);

  useEffect(() => { if (cleanCode(initialCode).length === CODE_LEN) open(initialCode); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Refresh in the background: every 3 s while the sender is still uploading, every 12 s afterwards so a
  // note the sender adds or edits shows up without reopening the package.
  const pkgCode = state.pkg?.code;
  const pkgUploading = state.pkg?.status === 'uploading';
  useEffect(() => {
    if (!pkgCode) return undefined;
    const id = setInterval(() => { if (!document.hidden) open(pkgCode, true); }, pkgUploading ? 3000 : 12000);
    return () => clearInterval(id);
  }, [pkgCode, pkgUploading, open]);

  const pkg = state.pkg;
  const ready = pkg?.status === 'ready';
  const uploadedCount = pkg ? pkg.files.filter(f => f.uploaded).length : 0;
  const receivedBytes = pkg ? pkg.files.reduce((sum, f) => sum + (f.received || 0), 0) : 0;
  const images = pkg ? pkg.files.filter(f => f.viewer === 'image') : [];
  const others = pkg ? pkg.files.filter(f => f.viewer !== 'image') : [];

  async function downloadAll() {
    for (const file of pkg.files) {
      const a = Object.assign(document.createElement('a'), { href: fileUrl(pkg.code, file.index, false), download: file.name });
      document.body.appendChild(a); a.click(); a.remove();
      await new Promise(r => setTimeout(r, 450));
    }
  }

  return <div className="hsd-pane">
    <form className="hsd-receive-form" onSubmit={e => { e.preventDefault(); open(); }}>
      <p className="hsd-sent-label" id="hsd-code-label">Escribe el código que te dieron</p>
      <CodeInput value={code} onChange={setCode} onSubmit={() => open()} disabled={state.status === 'loading'} />
      <button type="submit" className="htk-button htk-button--primary hsd-primary" disabled={code.length !== CODE_LEN || state.status === 'loading'}>
        {state.status === 'loading' ? 'Buscando…' : 'Abrir paquete'}
      </button>
    </form>

    {state.status === 'error' && <p className="hsd-alert" role="alert">{state.error}</p>}

    {pkg && <section className="hsd-package" aria-labelledby="hsd-package-title">
      <header className="hsd-package-head">
        <div>
          <h3 id="hsd-package-title">Paquete {openedCode}</h3>
          <p className="hsd-muted">{pkg.files.length} {pkg.files.length === 1 ? 'archivo' : 'archivos'}, {formatBytes(pkg.totalBytes)}{pkg.device ? `, enviado desde ${pkg.device}` : ''}. Vence en {timeLeft(pkg.expiresAt, now)}.</p>
        </div>
        <div className="hsd-package-actions">
          {(pkg.note || pkg.noteRevision > 0) && <NoteButton label="Ver nota" fresh={pkg.noteRevision > seenNote} onClick={() => setReadingNote(true)} />}
          {ready && pkg.files.length > 1 && <button type="button" className="htk-button" onClick={downloadAll}>Descargar todo</button>}
        </div>
      </header>
      {pkg.note && <NotePreview note={pkg.note} updatedAt={pkg.noteUpdatedAt} onOpen={() => setReadingNote(true)} />}
      {!ready && <div className="hsd-waiting" role="status">
        <p>Quien envía todavía está subiendo: {uploadedCount} de {pkg.files.length} archivos listos, {formatBytes(receivedBytes)} de {formatBytes(pkg.totalBytes)}. Esta vista se actualiza sola.</p>
        <ProgressBar value={(receivedBytes / Math.max(1, pkg.totalBytes)) * 100} label="Paquete disponible" />
      </div>}
      {images.length > 0 && <ul className="hsd-tiles" aria-label="Imágenes recibidas">
        {images.map(file => <li key={file.index} className="hsd-tile" data-ready={file.uploaded}>
          <button type="button" className="hsd-tile-btn" disabled={!file.uploaded} onClick={() => openFile(file)} aria-label={`Ver ${file.name}`}>
            {file.uploaded ? <img src={fileUrl(pkg.code, file.index, 'inline')} alt="" loading="lazy" /> : <span className="hsd-tile-wait" aria-hidden="true" />}
          </button>
          <span className="hsd-tile-swatch"><span className="hsd-row-name" title={file.name}>{file.name}</span><span className="hsd-row-size">{file.uploaded ? formatBytes(file.size) : 'Subiendo…'}</span></span>
          {file.uploaded && <a className="hsd-tile-dl" href={fileUrl(pkg.code, file.index, 'attachment')} download={file.name} aria-label={`Descargar ${file.name}`}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19.5h14" /></svg>
          </a>}
        </li>)}
      </ul>}
      {others.length > 0 && <ul className="hsd-docs" aria-label="Archivos recibidos">
        {others.map(file => <li key={file.index} className="hsd-doc" data-ready={file.uploaded}>
          <FileMark name={file.name} type={file.type} />
          <span className="hsd-row-text">
            <span className="hsd-row-name" title={file.name}>{file.name}</span>
            <span className="hsd-row-size">{file.path ? `${file.path}, ` : ''}{file.uploaded ? formatBytes(file.size) : `Subiendo… ${formatBytes(file.received || 0)} de ${formatBytes(file.size)}`}</span>
          </span>
          <span className="hsd-doc-actions">
            <ViewerButton file={file} onOpen={openFile} />
            {file.uploaded
              ? <a className="hsd-ghost hsd-ghost--accent" href={fileUrl(pkg.code, file.index, 'attachment')} download={file.name} aria-label={`Descargar ${file.name}`}>Descargar</a>
              : <span className="hsd-ghost" aria-disabled="true">Descargar</span>}
          </span>
        </li>)}
      </ul>}
      {preview && <Preview code={pkg.code} file={preview} onClose={() => setPreview(null)} />}
    </section>}
    {pkg && readingNote && <NoteReader code={pkg.code} note={pkg.note || ''} updatedAt={pkg.noteUpdatedAt} revision={pkg.noteRevision}
      onClose={() => { setReadingNote(false); setSeenNote(pkg.noteRevision); }} />}
    {pkg && viewer?.viewer === 'code' && (isMarkdownName(viewer.name) ? <MarkdownViewer file={viewer} src={fileUrl(pkg.code, viewer.index, 'text')} downloadHref={fileUrl(pkg.code, viewer.index, 'attachment')} onClose={() => setViewer(null)} /> : <CodeViewer file={viewer} src={fileUrl(pkg.code, viewer.index, 'text')} downloadHref={fileUrl(pkg.code, viewer.index, 'attachment')} onClose={() => setViewer(null)} />)}
    {pkg && viewer?.viewer === 'pdf' && <PdfViewer file={viewer} src={fileUrl(pkg.code, viewer.index, 'inline')} downloadHref={fileUrl(pkg.code, viewer.index, 'attachment')} onClose={() => setViewer(null)} />}

    {!pkg && state.status !== 'error' && <p className="hsd-muted hsd-hint">El código aparece en el dispositivo que envía, debajo del QR. Mayúsculas y guion son opcionales.</p>}
  </div>;
}

function RecentList({ onOpen, markdownOnly=false }) {
  const [items, setItems] = useState(readRecent);
  const now = useNow(60000);
  useEffect(() => { setItems(readRecent()); }, [now]);
  const visible=markdownOnly?items.filter(item=>item.markdownOnly===true):items;
  if (!visible.length) return null;
  return <section className="hsd-recent" aria-labelledby="hsd-recent-title">
    <h3 id="hsd-recent-title">Tus envíos de las últimas 24 horas</h3>
    <ul>{visible.map(item => <li key={item.code}>
      <button type="button" className="hsd-recent-row" onClick={() => onOpen(item)}>
        <span className="hsd-recent-code">{item.code}</span>
        <span className="hsd-recent-names">{item.names?.join(', ')}{item.count > (item.names?.length || 0) ? ` y ${item.count - item.names.length} más` : ''}</span>
        <span className="hsd-recent-left">{timeLeft(item.expiresAt, now)}</span>
      </button>
    </li>)}</ul>
  </section>;
}

// ---- shell -----------------------------------------------------------------------------------------

export default function HashcodSendTool({ onClose, initialCode = '', markdownOnly=false, initialFile=null }) {
  const reduce = useReducedMotion();
  const [tab, setTab] = useState(initialCode ? 'receive' : 'send');
  const [sent, setSent] = useState(null);
  const [prefill,setPrefill]=useState(initialFile);
  const tabs = useMemo(() => [['send', 'Enviar'], ['receive', 'Recibir']], []);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = event => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = previous; window.removeEventListener('keydown', onKey); };
  }, [onClose]);

  const onTabKey = event => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    setTab(t => (t === 'send' ? 'receive' : 'send'));
  };

  return createPortal(<div className="htk-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <motion.section className="htk-shell hsd" role="dialog" aria-modal="true" aria-labelledby="hsd-title"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: .985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: reduce ? 0 : .2 }}>
      <header className="htk-header">
        <div className="htk-title-group"><span className="htk-mark"><HashcodSendIcon /></span>
          <div><h2 id="hsd-title">{markdownOnly?"Markdown Container":"Enviar archivos"}</h2><p className="hsd-subtitle">{markdownOnly?"Enviar y recibir documentos Markdown con su visualización.":"De un dispositivo a otro, con un código."}</p></div></div>
        <button className="htk-icon-button" type="button" aria-label="Cerrar" onClick={onClose}>×</button>
      </header>
      <div className="hsd-tabs" role="tablist" aria-label="Modo" data-active={tab} onKeyDown={onTabKey}>
        <span className="hsd-tab-pill" aria-hidden="true" />
        {tabs.map(([id, label]) => <button key={id} type="button" role="tab" id={`hsd-tab-${id}`} aria-selected={tab === id} aria-controls={`hsd-panel-${id}`} tabIndex={tab === id ? 0 : -1} className="hsd-tab" onClick={() => setTab(id)}>
          <span className="hsd-tab-label">{label}</span>
        </button>)}
      </div>
      <div className="htk-scroll hsd-scroll">
        <div role="tabpanel" id="hsd-panel-send" aria-labelledby="hsd-tab-send" hidden={tab !== 'send'}>
          {sent ? <SentCard entry={sent} onBack={() => setSent(null)} /> : <>
            <SendPanel markdownOnly={markdownOnly} initialFile={prefill} onShowCode={entry=>{setPrefill(null);setSent(entry);}} />
            <RecentList markdownOnly={markdownOnly} onOpen={entry=>{setPrefill(null);setSent(entry);}} />
          </>}
        </div>
        <div role="tabpanel" id="hsd-panel-receive" aria-labelledby="hsd-tab-receive" hidden={tab !== 'receive'}>
          <ReceivePanel initialCode={initialCode} markdownOnly={markdownOnly} />
        </div>
      </div>
      <footer className="htk-footer"><span className="htk-muted">
        Los paquetes se borran solos a las 24 horas. Solo quien tiene el código puede verlos, y solo quien los envió puede eliminarlos antes.
      </span></footer>
    </motion.section>
  </div>, document.body);
}
