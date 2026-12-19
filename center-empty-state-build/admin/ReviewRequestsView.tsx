import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import ReviewChat from '../ReviewChat';
import { ReviewIcon } from '../ReviewIcons';
import CodeViewer from '../hashcod-send/CodeViewer.tsx';
import PdfViewer from '../hashcod-send/PdfViewer.tsx';
import ViewerShell from '../hashcod-send/ViewerShell.tsx';
import { CodeViewIcon, PdfViewIcon } from '../hashcod-send/icons.tsx';

// Negocio > Revisar solicitudes: the requests ARE the documents users upload to Files. The administrator — and only
// the administrator — opens them here without the file code (GET /api/admin/uploaded-files, /api/admin/uploaded-file;
// both behind adminRequire(), see admin-files-lib.php). Accounts still need each file's code. The AI review chat
// (ReviewChat) stays available from the header.

const FILTERS = [['all', 'Todos'], ['pdf', 'PDF'], ['image', 'Imágenes'], ['code', 'Código y texto'], ['media', 'Audio y video'], ['other', 'Otros']];
const fileUrl = (id, mode) => `/api/admin/uploaded-file?id=${encodeURIComponent(id)}&mode=${mode}`;
const dateText = iso => (iso ? new Date(iso).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
function sizeText(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB']; let v = bytes / 1024, u = 0;
  while (v >= 1024 && u < units.length - 1) { v /= 1024; u += 1; }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[u]}`;
}
const extOf = name => (/\.([A-Za-z0-9]{1,5})$/.exec(name || '')?.[1] || 'DOC').toUpperCase();
const group = f => (f.viewer === 'pdf' ? 'pdf' : f.viewer === 'image' ? 'image' : f.viewer === 'code' ? 'code' : f.viewer === 'video' || f.viewer === 'audio' ? 'media' : 'other');

const SearchIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>;
const RefreshIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M21 12a9 9 0 11-3-6.7M21 3v6h-6" /></svg>;
const DownloadIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19.5h14" /></svg>;
const PersonIcon = () => <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false"><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" /></svg>;
const MailIcon = () => <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3.5 6.5 8.5 6 8.5-6" /></svg>;
const PhoneIcon = () => <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M5 3h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2" /></svg>;
const EyeIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>;

interface DocumentsState { status: string; data: any; error: string }

function useDocuments(): [DocumentsState, () => Promise<void>] {
  const [state, setState] = useState<DocumentsState>({ status: 'loading', data: null, error: '' });
  const load = useCallback(async () => {
    setState(s => ({ ...s, status: s.data ? 'refreshing' : 'loading', error: '' }));
    try {
      const response = await fetch('/api/admin/uploaded-files', { credentials: 'same-origin', cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (response.status === 403) { window.location.assign('/'); return; }
      if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudieron leer los documentos.');
      setState({ status: 'ok', data, error: '' });
    } catch (e) { setState(s => ({ ...s, status: 'error', error: e?.message || 'No se pudieron leer los documentos.' })); }
  }, []);
  useEffect(() => { load(); }, [load]);
  return [state, load];
}

function MediaViewer({ file, onClose }) {
  const src = fileUrl(file.id, 'inline');
  return <ViewerShell label={`Vista de ${file.name}`} icon={<EyeIcon />} title={file.name} subtitle={`${sizeText(file.size)}, subido ${dateText(file.uploadedAt)}`} onClose={onClose}
    actions={<a className="hsv-btn hsv-btn--primary" href={fileUrl(file.id, 'attachment')} download={file.name}>Descargar</a>}>
    <div className="hadm-doc-stage">
      {file.viewer === 'image' && <img src={src} alt={file.name} />}
      {file.viewer === 'video' && <video src={src} controls playsInline />}
      {file.viewer === 'audio' && <audio src={src} controls />}
    </div>
  </ViewerShell>;
}

/** The documents users upload to Files, openable without the code. Shared by Revisar solicitudes and Tokenización. */
export function UploadedDocuments({ title = 'Revisar solicitudes', titleId = 'hadm-docs-title', mark = <ReviewIcon />, extraAction = null, className = '' }) {
  const reduce = useReducedMotion();
  const searchId = useId();
  const [state, load] = useDocuments();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [open, setOpen] = useState(null);
  const files = state.data?.files || [];
  const canOpen = state.data?.canOpen !== false;
  const counts = useMemo(() => files.reduce((acc, f) => { acc[group(f)] = (acc[group(f)] || 0) + 1; return acc; }, {}), [files]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return files.filter(f => (filter === 'all' || group(f) === filter) && (!q || [f.name, f.uploader?.name, f.uploader?.email, f.uploader?.phone].some(v => v && v.toLowerCase().includes(q))));
  }, [files, filter, query]);

  return <section className={`hadm-card hadm-docs ${className}`} aria-labelledby={titleId}>
      <header className="hadm-card-head hadm-docs-head">
        <div className="hadm-docs-titles">
          <span className="hadm-review-mark" aria-hidden="true">{mark}</span>
          <div>
            <h2 id={titleId}>{title}</h2>
            <p className="hadm-note">{state.data ? `${files.length.toLocaleString('es')} ${files.length === 1 ? 'documento subido' : 'documentos subidos'} por los usuarios, los más recientes primero` : 'Leyendo los documentos subidos…'}</p>
          </div>
        </div>
        <div className="hadm-accounts-tools">
          <label className="hadm-search" htmlFor={searchId}><SearchIcon /><input id={searchId} type="search" aria-label="Buscar por archivo o persona" placeholder="Buscar archivo o persona" value={query} autoComplete="off" onChange={e => setQuery(e.target.value)} /></label>
          <button type="button" className="hadm-icon-btn" aria-label="Actualizar documentos" title="Actualizar" onClick={load} disabled={state.status === 'loading' || state.status === 'refreshing'}><RefreshIcon /></button>
          {extraAction}
        </div>
      </header>

      <p className="hadm-password-note">Como administrador abres cualquier documento sin su código y ves quién lo subió (nombre, correo y teléfono que pide la plataforma al subir). Esos datos solo llegan aquí; las cuentas siguen necesitando el código de cada archivo.</p>
      {state.data && !canOpen && <p className="hadm-error-text" role="alert">{state.data.storageNote}</p>}

      <div className="hadm-docs-filters" role="group" aria-label="Filtrar por tipo">
        {FILTERS.map(([id, label]) => <button key={id} type="button" className="hadm-docs-filter" aria-pressed={filter === id} onClick={() => setFilter(id)}>
          {label}{id !== 'all' && counts[id] ? <span className="hadm-docs-count">{counts[id]}</span> : null}
        </button>)}
      </div>

      {state.status === 'error' && <p className="hadm-error-text" role="alert">{state.error} <button type="button" className="hadm-link" onClick={load}>Reintentar</button></p>}
      {state.status === 'loading' && <ul className="hadm-docs-list" aria-hidden="true">{[0, 1, 2].map(i => <li key={i} className="hadm-doc hadm-doc--skeleton"><span /><span /></li>)}</ul>}
      {state.data && shown.length === 0 && <div className="hadm-docs-empty">
        <p className="hadm-docs-empty-title">{files.length ? 'Ningún documento coincide' : 'Todavía no hay documentos subidos'}</p>
        <p className="hadm-note">{files.length ? 'Prueba con otro nombre o quita el filtro.' : 'Cuando los usuarios suban archivos a Files, aparecerán aquí.'}</p>
      </div>}

      {shown.length > 0 && <ul className="hadm-docs-list" aria-label="Documentos subidos">
        {shown.map((f, i) => <motion.li key={f.id} className="hadm-doc" data-kind={group(f)}
          initial={reduce || i > 12 ? false : { opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: reduce ? 0 : Math.min(i, 12) * .02 }}>
          <span className="hadm-doc-mark" aria-hidden="true">{extOf(f.name)}</span>
          <span className="hadm-acct-main">
            <span className="hadm-acct-email" title={f.name}>{f.name}</span>
            <span className="hadm-acct-meta"><span>{sizeText(f.size)}</span><span>{dateText(f.uploadedAt)}</span><span className="hadm-tag">{f.type.split(';')[0]}</span></span>
            {f.uploader
              ? <span className="hadm-doc-who" aria-label={`Subido por ${f.uploader.name}`}>
                  <span className="hadm-doc-who-name"><PersonIcon />{f.uploader.name}</span>
                  <a href={`mailto:${f.uploader.email}`}><MailIcon />{f.uploader.email}</a>
                  <a href={`tel:${f.uploader.phone.replace(/[^+\d]/g, '')}`}><PhoneIcon />{f.uploader.phone}</a>
                </span>
              : <span className="hadm-doc-who hadm-doc-who--none">Sin datos de contacto (subido antes de que se pidieran)</span>}
          </span>
          <span className="hadm-acct-actions">
            {f.viewer && <button type="button" className="hadm-btn hadm-doc-open" disabled={!canOpen} onClick={() => setOpen(f)} aria-label={`Ver ${f.name}`}>
              {f.viewer === 'pdf' ? <PdfViewIcon /> : f.viewer === 'code' ? <CodeViewIcon /> : <EyeIcon />}<span>Ver</span>
            </button>}
            {canOpen
              ? <a className="hadm-btn hadm-doc-dl" href={fileUrl(f.id, 'attachment')} download={f.name} aria-label={`Descargar ${f.name}`}><DownloadIcon /><span>Descargar</span></a>
              : <span className="hadm-btn hadm-doc-dl" aria-disabled="true"><DownloadIcon /><span>Descargar</span></span>}
          </span>
        </motion.li>)}
      </ul>}

    {open?.viewer === 'pdf' && <PdfViewer file={open} src={fileUrl(open.id, 'inline')} downloadHref={fileUrl(open.id, 'attachment')} onClose={() => setOpen(null)} />}
    {open?.viewer === 'code' && <CodeViewer file={open} src={fileUrl(open.id, 'text')} downloadHref={fileUrl(open.id, 'attachment')} onClose={() => setOpen(null)} />}
    {open && ['image', 'video', 'audio'].includes(open.viewer) && <MediaViewer file={open} onClose={() => setOpen(null)} />}
  </section>;
}

export default function ReviewRequestsView() {
  const [chat, setChat] = useState(false);
  return <div className="hadm-grid">
    <UploadedDocuments extraAction={<button type="button" className="hadm-btn hadm-docs-ai" onClick={() => setChat(true)}><ReviewIcon />Revisión con IA</button>} />
    {chat && <ReviewChat onClose={() => setChat(false)} />}
  </div>;
}
