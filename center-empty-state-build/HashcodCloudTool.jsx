import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './hashcod-cloud-tool.css';

function CloudMark() {
  return (
    <svg viewBox="0 0 255 255" className="hcloud-mark" aria-hidden="true" focusable="false">
      <path d="M209.052,90.358c-10.854-35.799-43.671-60.366-81.553-60.366c-18.328,0-35.641,5.671-50.303,16.438c-5.288-1.066-10.679-1.605-16.072-1.605c-19.712,0-38.369,7.349-53.955,21.252l9.984,11.193c1.202-1.072,2.425-2.079,3.657-3.053c12.078-9.544,25.614-14.393,40.313-14.393c5.398,0,10.793,0.663,16.035,1.97l3.603,0.899l2.899-2.321c12.567-10.062,27.727-15.38,43.838-15.38c32.671,0,60.771,22.171,68.333,53.916l1.27,5.331l5.465,0.41c20.99,1.571,37.433,19.307,37.433,40.375c0,22.334-18.17,40.504-40.504,40.504h-24.058v-44.701h8.762v-15H70.8v15h8.762v44.701H64.306C37.118,185.528,15,163.409,15,136.221c0-28.633,21.122-52.823,46.124-52.823c14.289,0,27.556,7.14,35.487,19.1l12.5-8.291c-10.718-16.16-28.657-25.809-47.987-25.809c-10.664,0-20.914,3.087-29.985,8.858c-4.906,3.12-9.474,7.014-13.563,11.656C6.242,101.781,0,118.582,0,136.221c0,35.459,28.848,64.308,64.306,64.308h15.256v24.479h95.877v-24.479h24.058c30.605,0,55.504-24.899,55.504-55.504C255,117.972,235.214,94.929,209.052,90.358z M160.439,210.008H94.562v-69.071h65.877V210.008z M82.255,107.712l-12.488,8.311c-1.945-2.924-5.177-4.67-8.643-4.67c-3.467,0-6.699,1.746-8.645,4.67l-12.488-8.311c4.734-7.113,12.634-11.359,21.133-11.359C69.622,96.353,77.521,100.599,82.255,107.712z M148.633,159.617h-42.266v-12h42.266V159.617z M148.633,180.489h-42.266v-12h42.266V180.489z M148.633,201.36h-42.266v-12h42.266V201.36z" />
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
