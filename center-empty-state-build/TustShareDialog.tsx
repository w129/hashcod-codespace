import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Checkbox } from './animate-ui/checkbox-radix';
import { getPanes, subscribePanes } from './hatch-pane-registry';
import { useTust } from './TustContext';
import TustIcon from './TustIcon';
import TustStackPreview from './TustStackPreview';
import { snapshotTust } from './tust-stack';
import { callShareApi, slugify } from './hatch-share-api';
import useShareDialogFocus from './useShareDialogFocus';

export default function TustShareDialog({ onClose }) {
  const tust = useTust();
  const [panes, setPanes] = useState(getPanes);
  const [name, setName] = useState('tust');
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState('');
  const [url, setUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [snapshot, setSnapshot] = useState(null);
  const rootRef = useRef(null), request = useRef(null), busy = useRef(false), alive = useRef(true), copyTimer = useRef(null);
  useEffect(() => subscribePanes(() => setPanes(getPanes())) as () => void, []);
  useShareDialogFocus(rootRef, onClose, busy);
  useEffect(() => { alive.current = true; return () => { alive.current = false; request.current?.abort(); clearTimeout(copyTimer.current); tust.setBusy(false); }; }, []);

  function reset() {
    if (busy.current) return;
    setStatus('idle'); setError(''); setUrl(''); setCopied(false); setSnapshot(null);
    clearTimeout(copyTimer.current);
  }
  const idsKey = JSON.stringify(tust.ids);
  useEffect(() => { reset(); }, [idsKey]);
  const current = useMemo(() => {
    try { return { snapshot: snapshotTust(panes, tust.ids), error: '' }; }
    catch (failure) { return { snapshot: null, error: failure.message }; }
  }, [panes, idsKey]);
  const chosen = snapshot || current.snapshot;
  // Preview selected panes even when over the size limit, but never silently omit missing selections at creation.
  const previewFiles = chosen?.files || tust.ids.map(id => panes.find(pane => pane.id === id)).filter(Boolean);
  const bytes = chosen?.bytes ?? previewFiles.reduce((total, file) => total + new TextEncoder().encode(file.code || '').byteLength, 0);
  const missing = tust.ids.filter(id => !panes.some(pane => pane.id === id));

  async function create() {
    if (busy.current) return;
    busy.current = true; tust.setBusy(true); setStatus('creating'); setError(''); setUrl('');
    const controller = new AbortController(); request.current = controller;
    const timeout = setTimeout(() => controller.abort(), 35000);
    try {
      const fresh = snapshotTust(getPanes(), tust.ids);
      const slug = slugify(name);
      setName(slug); setSnapshot(fresh);
      await tust.ensureFreshOwner({ signal: controller.signal });
      if (!alive.current) return;
      if (controller.signal.aborted) throw new Error('La comprobación tardó demasiado. Vuelve a intentarlo.');
      const result = await callShareApi({ action: 'create', slug, label: 'Tust', files: fresh.files }, controller.signal);
      if (!alive.current) return;
      if (result.ok && typeof result.data.url === 'string' && result.data.url) { setUrl(result.data.url); setStatus('created'); return; }
      if (result.status === 403) window.dispatchEvent(new CustomEvent('hashcod:pro-required'));
      throw new Error(result.data.error || 'No se pudo crear el enlace de Tust. Vuelve a intentarlo.');
    } catch (failure) {
      if (alive.current) { setSnapshot(null); setStatus('error'); setError(failure.message || 'No se pudo crear Tust.'); }
    } finally {
      clearTimeout(timeout); request.current = null; busy.current = false;
      if (alive.current) tust.setBusy(false);
    }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(url); setCopied(true); clearTimeout(copyTimer.current); copyTimer.current = setTimeout(() => setCopied(false), 1400); }
    catch { setError('No se pudo copiar. Selecciona el enlace y cópialo manualmente.'); }
  }
  function toggle(id) { if (!busy.current) { reset(); tust.toggle(id); } }
  const creating = status === 'creating';
  return createPortal(<div className="hsd-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy.current) onClose(); }}>
    <section ref={rootRef} className="hsd-shell hsd-shell--tust" role="dialog" aria-modal="true" aria-label="Compartir pila Tust" aria-busy={creating}>
      <aside className="hsd-sidebar"><div className="hsd-sidebar-head">Bloques de Tust</div><p className="tust-sidebar-hint">Marca solo el código que quieres publicar.</p>
        <div className="hsd-sidebar-content tust-selection-list">
          {panes.map(pane => <label key={pane.id} className={`tust-selection${tust.ids.includes(pane.id) ? ' is-selected' : ''}`}>
            <Checkbox className="tust-checkbox" aria-label={`Incluir ${pane.filename} en Tust`} checked={tust.ids.includes(pane.id)} disabled={creating || !tust.ready || (pane.ready === false && !tust.ids.includes(pane.id))} onCheckedChange={() => toggle(pane.id)} />
            <span>{pane.filename}<small>{pane.ready === false ? 'Cargando bloque…' : pane.lang}</small></span>
          </label>)}
          {missing.map(id => <label key={id} className="tust-selection"><Checkbox className="tust-checkbox" aria-label={`Quitar bloque no disponible ${id}`} checked disabled={creating || !tust.ready} onCheckedChange={() => toggle(id)} /><span>Bloque no disponible<small>{id}</small></span></label>)}
        </div>
      </aside>
      <div className="hsd-content"><header className="hsd-content-header"><span className="hsd-name-icon tust-title-icon"><TustIcon /></span>
        <input className="hsd-content-name" aria-label="Nombre del enlace compartido" value={name} disabled={creating} maxLength={40} onChange={event => { reset(); setName(event.target.value); }} onBlur={event => { if (!creating) setName(slugify(event.target.value)); }} />
        <button type="button" className={`hsd-link-button${status === 'created' ? ' is-done' : ''}`} aria-label={status === 'created' ? 'Copiar enlace' : 'Crear enlace para compartir Tust'} title={status === 'created' ? 'Copiar enlace' : 'Crear enlace para compartir Tust'} disabled={creating || !tust.ready || (!current.snapshot && status !== 'created')} onClick={status === 'created' ? copy : create}>
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M10 13a5 5 0 0 0 7 .2l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7-.2l-3 3a5 5 0 0 0 7 7l2-2" /></svg>
        </button>
        <button type="button" className="hsd-close" aria-label="Cerrar" disabled={creating} onClick={onClose}>×</button>
      </header><div className="hsd-page">
        <h2 className="hsd-page-title">Tu pila Tust</h2>
        {creating && <p className="hsd-status" role="status">Creando enlace de {snapshot?.files.length || tust.ids.length} bloques…</p>}
        {(tust.notice || error || (!snapshot && current.error)) && <p className="hsd-error" role="alert">{tust.notice || error || current.error}</p>}
        {status === 'created' && url && <div className="hsd-result"><input className="hsd-result-url" aria-label="Enlace para compartir" value={url} readOnly onFocus={event => event.target.select()} /><button type="button" className="hsd-result-copy" onClick={copy}>{copied ? 'Copiado' : 'Copiar'}</button></div>}
        <TustStackPreview files={previewFiles} bytes={bytes} frozen={Boolean(snapshot)} />
      </div></div>
    </section>
  </div>, document.body);
}
