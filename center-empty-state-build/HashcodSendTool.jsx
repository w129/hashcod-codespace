import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import QRCode from 'qrcode';
import HashcodSendIcon from './HashcodSendIcon';
import './tokenization.css';
import './hashcod-send-tool.css';

// Hashcod Send (Toolbook circle 18): send files from one device to another through the platform.
// The sender uploads a package and gets a code like K7Q-4MP; on any other device inside the platform,
// typing that code (or opening the link / scanning the QR) shows the package's files with previews.
// Backend: /api/hashcod-send (hashcod-send-api.php). Packages expire after 24 hours.
// UI patterns adapted from Watermelon UI (MIT): upload alert with progress (alert-7), copy → check
// (button-34), link field with attached copy (button-15) and the joined segmented code (split-to-edit).
const API = '/api/hashcod-send';
const CODE_LEN = 6;
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const MAX_FILES = 20;
const MAX_FILE = 50 * 1048576;
const MAX_TOTAL = 200 * 1048576;
const RECENT_KEY = 'hashcod-send-recent-v1';
export const SEND_LINK_PARAM = 'hashcod-send';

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

function fileUrl(code, index, inline) {
  return `${API}?action=file&code=${encodeURIComponent(code)}&index=${index}&disposition=${inline ? 'inline' : 'attachment'}`;
}

function shareLink(code) {
  return `${window.location.origin}/#${SEND_LINK_PARAM}=${cleanCode(code)}`;
}

async function api(url, options) {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) {
    const error = new Error(data.error || 'No se pudo conectar con la plataforma.');
    error.status = response.status;
    error.code = data.code;
    throw error;
  }
  return data;
}
const postJson = body => api(API, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify(body) });

// XHR (not fetch) so the upload reports real progress.
function uploadOne({ code, ownerToken, index, file, onProgress, signal }) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const form = new FormData();
    form.append('action', 'upload');
    form.append('code', code);
    form.append('ownerToken', ownerToken);
    form.append('index', String(index));
    form.append('file', file, file.name);
    xhr.open('POST', API);
    xhr.withCredentials = true;
    xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
    xhr.upload.onprogress = event => { if (event.lengthComputable) onProgress(event.loaded); };
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.status >= 200 && xhr.status < 300 && data.ok) resolve(data);
      else reject(new Error(data.error || `La subida de «${file.name}» falló.`));
    };
    xhr.onerror = () => reject(new Error('Se cortó la conexión durante la subida.'));
    xhr.onabort = () => reject(Object.assign(new Error('Envío cancelado.'), { aborted: true }));
    signal.current = xhr;
    xhr.send(form);
  });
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
  return <div className="hsd-progress" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value)}>
    <span style={{ transform: `scaleX(${Math.max(0, Math.min(1, value / 100))})` }} />
  </div>;
}

// ---- send ------------------------------------------------------------------------------------------

function SendPanel({ onShowCode }) {
  const [files, setFiles] = useState([]);
  const [note, setNote] = useState('');
  const [dragging, setDragging] = useState(false);
  const [phase, setPhase] = useState('pick'); // pick | uploading | error
  const [error, setError] = useState('');
  const [progress, setProgress] = useState({ loaded: 0, total: 0, current: 0 });
  const inputRef = useRef(null);
  const xhrRef = useRef(null);
  const packageRef = useRef(null);
  const cancelled = useRef(false);

  const filesRef = useRef(files);
  filesRef.current = files;
  useEffect(() => () => filesRef.current.forEach(f => f.previewUrl && URL.revokeObjectURL(f.previewUrl)), []);

  const total = files.reduce((sum, f) => sum + f.file.size, 0);

  const addFiles = useCallback(list => {
    const next = [...filesRef.current];
    const rejected = [];
    for (const file of Array.from(list || [])) {
      if (next.length >= MAX_FILES) { rejected.push(`máximo ${MAX_FILES} archivos`); break; }
      if (file.size > MAX_FILE) { rejected.push(`«${file.name}» supera 50 MB`); continue; }
      if (next.some(f => f.file.name === file.name && f.file.size === file.size && f.file.lastModified === file.lastModified)) continue;
      if (next.reduce((sum, f) => sum + f.file.size, 0) + file.size > MAX_TOTAL) { rejected.push(`«${file.name}» haría pasar el paquete de 200 MB`); continue; }
      next.push({ id: `${file.name}-${file.size}-${file.lastModified}-${Math.random().toString(36).slice(2, 7)}`, file, previewUrl: file.type.startsWith('image/') ? URL.createObjectURL(file) : '' });
    }
    setError(rejected.length ? `No se agregó: ${rejected.join(', ')}.` : '');
    setFiles(next);
  }, []);

  // Paste files straight into the panel (screenshots, copied files).
  useEffect(() => {
    if (phase !== 'pick') return undefined;
    const onPaste = event => { if (event.clipboardData?.files?.length) { event.preventDefault(); addFiles(event.clipboardData.files); } };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [phase, addFiles]);

  const removeFile = id => setFiles(current => {
    const gone = current.find(f => f.id === id);
    if (gone?.previewUrl) URL.revokeObjectURL(gone.previewUrl);
    return current.filter(f => f.id !== id);
  });

  async function send() {
    if (!files.length) return;
    setError(''); setPhase('uploading'); cancelled.current = false;
    setProgress({ loaded: 0, total, current: 0 });
    try {
      const created = await postJson({ action: 'create', note, device: deviceLabel(), files: files.map(f => ({ name: f.file.name, size: f.file.size, type: f.file.type })) });
      packageRef.current = created;
      let done = 0;
      for (let i = 0; i < files.length; i += 1) {
        if (cancelled.current) throw Object.assign(new Error('Envío cancelado.'), { aborted: true });
        setProgress(p => ({ ...p, current: i }));
        await uploadOne({ code: created.code, ownerToken: created.ownerToken, index: i, file: files[i].file, signal: xhrRef, onProgress: loaded => setProgress(p => ({ ...p, loaded: done + loaded })) });
        done += files[i].file.size;
        setProgress(p => ({ ...p, loaded: done }));
      }
      const finished = await postJson({ action: 'finish', code: created.code, ownerToken: created.ownerToken });
      const entry = { code: created.code, ownerToken: created.ownerToken, expiresAt: created.expiresAt, count: files.length, totalBytes: total, names: files.slice(0, 3).map(f => f.file.name) };
      writeRecent([entry, ...readRecent().filter(r => r.code !== entry.code)]);
      files.forEach(f => f.previewUrl && URL.revokeObjectURL(f.previewUrl));
      setFiles([]); setNote(''); setPhase('pick'); packageRef.current = null;
      onShowCode({ ...entry, package: finished.package });
    } catch (e) {
      const pkg = packageRef.current;
      if (pkg) postJson({ action: 'delete', code: pkg.code, ownerToken: pkg.ownerToken }).catch(() => {});
      packageRef.current = null;
      setPhase(e?.aborted ? 'pick' : 'error');
      setError(e?.aborted ? '' : (e?.message || 'No se pudo enviar el paquete.'));
    }
  }

  function cancel() {
    cancelled.current = true;
    try { xhrRef.current?.abort(); } catch { /* already finished */ }
  }

  const percent = progress.total ? (progress.loaded / progress.total) * 100 : 0;

  if (phase === 'uploading') {
    const current = files[progress.current]?.file.name || '';
    return <div className="hsd-pane">
      <div className="hsd-upload" role="status" aria-live="polite">
        <span className="hsd-upload-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 15V4m0 0L7.5 8.5M12 4l4.5 4.5M5 15v3.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V15" /></svg></span>
        <div className="hsd-upload-body">
          <p className="hsd-upload-title">Subiendo {files.length === 1 ? `«${current}»` : `${files.length} archivos`}</p>
          <p className="hsd-upload-sub">{files.length > 1 ? `Archivo ${progress.current + 1} de ${files.length}: ${current}` : 'Espera mientras se sube tu archivo.'}</p>
          <ProgressBar value={percent} label="Progreso del envío" />
          <div className="hsd-upload-meta"><span>{formatBytes(progress.loaded)} de {formatBytes(progress.total)}</span><span>{Math.round(percent)} %</span></div>
          <div className="hsd-upload-actions"><button type="button" className="hsd-ghost" onClick={cancel}>Cancelar</button></div>
        </div>
      </div>
    </div>;
  }

  return <div className="hsd-pane">
    <label className="hsd-drop" data-dragging={dragging} data-compact={files.length > 0}
      onDragEnter={e => { e.preventDefault(); setDragging(true); }} onDragOver={e => { e.preventDefault(); setDragging(true); }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false); }}
      onDrop={e => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); }}>
      <input ref={inputRef} type="file" multiple className="htk-sr-only" onChange={e => { addFiles(e.target.files); e.target.value = ''; }} />
      <span className="hsd-drop-icon" aria-hidden="true"><HashcodSendIcon /></span>
      <span className="hsd-drop-title">{files.length ? 'Agregar más archivos' : 'Arrastra archivos aquí o toca para elegirlos'}</span>
      {!files.length && <span className="hsd-drop-sub">Hasta {MAX_FILES} archivos, 50 MB cada uno y 200 MB por paquete. También puedes pegarlos.</span>}
    </label>

    {files.length > 0 && <>
      <ul className="hsd-list" aria-label="Archivos del paquete">
        <AnimatePresence initial={false}>
          {files.map(f => <motion.li key={f.id} layout initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: .16 }} className="hsd-row">
            {f.previewUrl ? <img className="hsd-thumb" src={f.previewUrl} alt="" /> : <FileMark name={f.file.name} type={f.file.type} />}
            <span className="hsd-row-text"><span className="hsd-row-name">{f.file.name}</span><span className="hsd-row-size">{formatBytes(f.file.size)}</span></span>
            <button type="button" className="hsd-icon-btn" onClick={() => removeFile(f.id)} aria-label={`Quitar ${f.file.name}`}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
            </button>
          </motion.li>)}
        </AnimatePresence>
      </ul>
      <div className="hsd-summary"><span>{files.length} {files.length === 1 ? 'archivo' : 'archivos'}</span><span>{formatBytes(total)} de 200 MB</span></div>
      <label className="hsd-field"><span>Mensaje para quien recibe (opcional)</span>
        <input type="text" value={note} maxLength={280} onChange={e => setNote(e.target.value)} placeholder="Por ejemplo: fotos del viaje" />
      </label>
    </>}

    {error && <p className="hsd-alert" role="alert">{error}</p>}

    <div className="hsd-actions">
      <button type="button" className="htk-button htk-button--primary hsd-primary" disabled={!files.length} onClick={send}>
        Enviar y obtener código
      </button>
    </div>
  </div>;
}

function SentCard({ entry, onBack }) {
  const [qr, setQr] = useState('');
  const [status, setStatus] = useState({ downloads: 0, gone: false });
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
        if (live) setStatus({ downloads: data.downloads || 0, gone: !!data.gone });
      } catch { /* next poll retries */ }
    };
    poll();
    const id = setInterval(poll, 8000);
    return () => { live = false; clearInterval(id); };
  }, [entry.code, entry.ownerToken]);

  async function remove() {
    setDeleting(true);
    try { await postJson({ action: 'delete', code: entry.code, ownerToken: entry.ownerToken }); } catch { /* already gone */ }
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
        <p className="hsd-muted">En el otro dispositivo, abre Enviar archivos en la Toolbook, toca Recibir y escribe este código. Vence en {timeLeft(entry.expiresAt, now)}.</p>
        <div className="hsd-link"><span className="hsd-link-text">{link}</span><CopyButton text={link} label="Copiar enlace" className="hsd-copy--solid" /></div>
      </div>
      <figure className="hsd-qr">
        {qr ? <img src={qr} width="176" height="176" alt={`Código QR del enlace al paquete ${entry.code}`} /> : <span className="hsd-qr-ph" aria-hidden="true" />}
        <figcaption>Escanéalo con el teléfono</figcaption>
      </figure>
    </div>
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

function Preview({ code, file, onClose }) {
  const src = fileUrl(code, file.index, true);
  const [text, setText] = useState(null);
  const ref = useRef(null);
  const reduce = useReducedMotion();
  useEffect(() => { ref.current?.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' }); }, [file.index, reduce]);
  useEffect(() => {
    if (file.type !== 'text/plain') return undefined;
    let live = true;
    fetch(src, { credentials: 'same-origin' }).then(r => r.text()).then(t => { if (live) setText(t.slice(0, 200000)); }).catch(() => { if (live) setText(''); });
    return () => { live = false; };
  }, [src, file.type]);
  let body;
  if (file.type.startsWith('image/')) body = <img className="hsd-preview-media" src={src} alt={file.name} />;
  else if (file.type.startsWith('video/')) body = <video className="hsd-preview-media" src={src} controls playsInline />;
  else if (file.type.startsWith('audio/')) body = <audio className="hsd-preview-audio" src={src} controls />;
  else if (file.type === 'application/pdf') body = <iframe className="hsd-preview-frame" src={src} title={file.name} />;
  else body = text === null ? <p className="hsd-muted">Cargando…</p> : <pre className="hsd-preview-text">{text || 'Archivo vacío.'}</pre>;
  return <div ref={ref} className="hsd-preview" role="region" aria-label={`Vista previa de ${file.name}`}>
    <div className="hsd-preview-bar">
      <span className="hsd-row-name">{file.name}</span>
      <div className="hsd-preview-actions">
        <a className="htk-button" href={fileUrl(code, file.index, false)} download={file.name}>Descargar</a>
        <button type="button" className="htk-button" onClick={onClose}>Cerrar vista previa</button>
      </div>
    </div>
    <div className="hsd-preview-body">{body}</div>
  </div>;
}

function ReceivePanel({ initialCode }) {
  const [code, setCode] = useState(cleanCode(initialCode));
  const [state, setState] = useState({ status: 'idle', error: '', pkg: null });
  const [preview, setPreview] = useState(null);
  const now = useNow(30000);
  const openedCode = state.pkg?.code;

  const open = useCallback(async (value = code) => {
    const clean = cleanCode(value);
    if (clean.length !== CODE_LEN) { setState({ status: 'error', error: `El código tiene ${CODE_LEN} caracteres.`, pkg: null }); return; }
    setState(s => ({ ...s, status: 'loading', error: '' }));
    setPreview(null);
    try {
      const data = await api(`${API}?action=open&code=${clean}`);
      setState({ status: 'ready', error: '', pkg: data.package });
    } catch (e) {
      setState({ status: 'error', error: e?.message || 'No se pudo abrir el paquete.', pkg: null });
    }
  }, [code]);

  useEffect(() => { if (cleanCode(initialCode).length === CODE_LEN) open(initialCode); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // While the sender is still uploading, refresh until the package is ready.
  useEffect(() => {
    if (state.pkg?.status !== 'uploading') return undefined;
    const id = setInterval(() => { open(state.pkg.code); }, 3000);
    return () => clearInterval(id);
  }, [state.pkg, open]);

  const pkg = state.pkg;
  const ready = pkg?.status === 'ready';
  const uploadedCount = pkg ? pkg.files.filter(f => f.uploaded).length : 0;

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
        {ready && pkg.files.length > 1 && <button type="button" className="htk-button" onClick={downloadAll}>Descargar todo</button>}
      </header>
      {pkg.note && <blockquote className="hsd-note">{pkg.note}</blockquote>}
      {!ready && <div className="hsd-waiting" role="status">
        <p>Quien envía todavía está subiendo los archivos ({uploadedCount} de {pkg.files.length}). Esta vista se actualiza sola.</p>
        <ProgressBar value={(uploadedCount / Math.max(1, pkg.files.length)) * 100} label="Archivos disponibles" />
      </div>}
      <ul className="hsd-grid" aria-label="Archivos recibidos">
        {pkg.files.map(file => <li key={file.index} className="hsd-card" data-ready={file.uploaded}>
          <button type="button" className="hsd-card-visual" disabled={!file.uploaded || !file.previewable} onClick={() => setPreview(file)} aria-label={file.previewable ? `Ver ${file.name}` : file.name}>
            {file.uploaded && file.type.startsWith('image/') && file.previewable
              ? <img src={fileUrl(pkg.code, file.index, true)} alt="" loading="lazy" />
              : <FileMark name={file.name} type={file.type} />}
          </button>
          <div className="hsd-card-body">
            <span className="hsd-row-name" title={file.name}>{file.name}</span>
            <span className="hsd-row-size">{file.uploaded ? formatBytes(file.size) : 'Subiendo…'}</span>
          </div>
          <div className="hsd-card-actions">
            {file.previewable && <button type="button" className="hsd-ghost" disabled={!file.uploaded} onClick={() => setPreview(file)}>Ver</button>}
            {file.uploaded
              ? <a className="hsd-ghost hsd-ghost--accent" href={fileUrl(pkg.code, file.index, false)} download={file.name}>Descargar</a>
              : <span className="hsd-ghost" aria-disabled="true">Descargar</span>}
          </div>
        </li>)}
      </ul>
      {preview && <Preview code={pkg.code} file={preview} onClose={() => setPreview(null)} />}
    </section>}

    {!pkg && state.status !== 'error' && <p className="hsd-muted hsd-hint">El código aparece en el dispositivo que envía, debajo del QR. Mayúsculas y guion son opcionales.</p>}
  </div>;
}

function RecentList({ onOpen }) {
  const [items, setItems] = useState(readRecent);
  const now = useNow(60000);
  useEffect(() => { setItems(readRecent()); }, [now]);
  if (!items.length) return null;
  return <section className="hsd-recent" aria-labelledby="hsd-recent-title">
    <h3 id="hsd-recent-title">Tus envíos de las últimas 24 horas</h3>
    <ul>{items.map(item => <li key={item.code}>
      <button type="button" className="hsd-recent-row" onClick={() => onOpen(item)}>
        <span className="hsd-recent-code">{item.code}</span>
        <span className="hsd-recent-names">{item.names?.join(', ')}{item.count > (item.names?.length || 0) ? ` y ${item.count - item.names.length} más` : ''}</span>
        <span className="hsd-recent-left">{timeLeft(item.expiresAt, now)}</span>
      </button>
    </li>)}</ul>
  </section>;
}

// ---- shell -----------------------------------------------------------------------------------------

export default function HashcodSendTool({ onClose, initialCode = '' }) {
  const reduce = useReducedMotion();
  const [tab, setTab] = useState(initialCode ? 'receive' : 'send');
  const [sent, setSent] = useState(null);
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
          <div><h2 id="hsd-title">Enviar archivos</h2><p className="hsd-subtitle">De un dispositivo a otro, con un código.</p></div></div>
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
            <SendPanel onShowCode={setSent} />
            <RecentList onOpen={setSent} />
          </>}
        </div>
        <div role="tabpanel" id="hsd-panel-receive" aria-labelledby="hsd-tab-receive" hidden={tab !== 'receive'}>
          <ReceivePanel initialCode={initialCode} />
        </div>
      </div>
      <footer className="htk-footer"><span className="htk-muted">
        Los paquetes se borran solos a las 24 horas. Solo quien tiene el código puede verlos, y solo quien los envió puede eliminarlos antes.
      </span></footer>
    </motion.section>
  </div>, document.body);
}
