import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './hashcod-cloud-tool.css';

function CloudMark() {
  return (
    <svg viewBox="0 0 100 100" className="hcloud-mark" aria-hidden="true" focusable="false">
      <path d="m27.49 89.47c-15.83-.18-24.26-11.96-24.16-29.08.07-18.55 7.63-36.73 20.73-49.87l11.33 11.3c-10.15 10.18-16 24.25-16.06 38.63.05 14.16 6.38 15.18 17.93 10.69-3.27-8.13-3.03-18.45.8-30.4 1.95-6.11 4.76-13.02 10.75-17.92 6.83-5.59 18.32-7.23 25.73-.29 13.32 12.77.85 38.07-10.59 49.47 8.23-.62 13.95-6.03 18.74-14.21l13.98 7.78c-8.45 16.41-29.41 29.63-48.75 18.28-6.09 3.14-13.88 5.7-20.43 5.63zm34.96-55.55c-5.42.3-7.48 6.86-9.15 11.69-1.34 4.2-2.94 10.78-2.04 16.35 5.78-5.52 10.16-12.52 12.31-20.14 1.09-4.16 1.26-8.16-1.12-7.9z" />
    </svg>
  );
}

function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

// Hashcod Cloud: upload anything, store it for good. Free to open and browse for everyone; only
// uploading a new file requires real Hashcod Pro (platformPaidGuard on the server — this UI just
// reflects that, it never enforces it). There is no delete button anywhere in this tool, on purpose:
// nothing stored here is ever removed.
export default function HashcodCloudTool({ onClose }) {
  const [status, setStatus] = useState(null); // {configured, canUpload}
  const [files, setFiles] = useState(null);
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef(null);
  const rootRef = useRef(null);

  const refresh = useCallback(async () => {
    try {
      const [statusRes, listRes] = await Promise.all([
        fetch('/api/hashcod-cloud?action=status', { credentials: 'same-origin', cache: 'no-store', headers: { 'X-Requested-With': 'XMLHttpRequest' } }),
        fetch('/api/hashcod-cloud?action=list', { credentials: 'same-origin', cache: 'no-store', headers: { 'X-Requested-With': 'XMLHttpRequest' } }),
      ]);
      const statusData = await statusRes.json();
      if (statusData?.ok) setStatus(statusData);
      const listData = await listRes.json();
      if (listData?.ok) setFiles(listData.files);
      else if (!statusData?.configured) setFiles([]);
    } catch { /* leave whatever state we already had */ }
  }, []);

  useEffect(() => {
    refresh();
    document.body.classList.add('hco-open');
    const onKey = event => { if (event.key === 'Escape' && !event.defaultPrevented) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.classList.remove('hco-open'); window.removeEventListener('keydown', onKey); };
  }, [refresh, onClose]);

  async function upload(file) {
    if (!file) return;
    setUploading(true); setError('');
    try {
      const body = new FormData();
      body.append('action', 'upload');
      body.append('file', file);
      const response = await fetch('/api/hashcod-cloud', { method: 'POST', credentials: 'same-origin', body, headers: { 'X-Requested-With': 'XMLHttpRequest' } });
      const data = await response.json();
      if (!response.ok || !data?.ok) {
        if (response.status === 403) { window.dispatchEvent(new CustomEvent('hashcod:pro-required')); setError('Guardar archivos requiere Hashcod Pro.'); }
        else setError(data?.error || 'No se pudo subir el archivo.');
        return;
      }
      await refresh();
    } catch {
      setError('No se pudo subir el archivo. Revisa tu conexión.');
    } finally {
      setUploading(false);
    }
  }

  function onDrop(event) {
    event.preventDefault();
    const file = event.dataTransfer?.files?.[0];
    if (file) upload(file);
  }

  return createPortal(
    <div className="hcloud-backdrop" role="dialog" aria-modal="true" aria-label="Hashcod Cloud">
      <section ref={rootRef} className="hcloud-shell" onDragOver={e => e.preventDefault()} onDrop={onDrop}>
        <header className="hcloud-head">
          <div className="hcloud-brand"><CloudMark /><span>Hashcod Cloud</span></div>
          <button type="button" className="hcloud-close" aria-label="Cerrar" onClick={onClose}>×</button>
        </header>

        <p className="hcloud-pitch">Sube cualquier tipo de archivo y se guarda en la plataforma para siempre: nunca se borra. Abrir y explorar Hashcod Cloud es gratis para todos; lo único que requiere Hashcod Pro es guardar archivos nuevos.</p>

        {status && !status.configured && (
          <p className="hcloud-note" role="alert">El administrador todavía no configuró el almacenamiento de Hashcod Cloud.</p>
        )}

        <div className="hcloud-upload">
          <input ref={inputRef} type="file" hidden onChange={e => { upload(e.target.files?.[0]); e.target.value = ''; }} />
          <button type="button" className="hcloud-upload-btn" disabled={uploading || (status && !status.configured)} onClick={() => inputRef.current?.click()}>
            {uploading ? 'Subiendo…' : 'Subir archivo'}
          </button>
          <span className="hcloud-upload-hint">{status && !status.canUpload ? 'Requiere Hashcod Pro' : 'O arrástralo aquí · hasta 500 MB'}</span>
        </div>

        {error && <p className="hcloud-error" role="alert">{error}</p>}

        <div className="hcloud-list" aria-label="Tus archivos">
          {files === null && <p className="hcloud-empty">Cargando…</p>}
          {files !== null && files.length === 0 && <p className="hcloud-empty">Aún no has guardado ningún archivo.</p>}
          {files !== null && files.map(file => (
            <a key={file.key} className="hcloud-item" href={`/api/hashcod-cloud?action=download&key=${encodeURIComponent(file.key)}`}>
              <span className="hcloud-item-name">{file.filename}</span>
              <span className="hcloud-item-meta">{formatSize(file.size)}</span>
            </a>
          ))}
        </div>
      </section>
    </div>,
    document.body
  );
}
