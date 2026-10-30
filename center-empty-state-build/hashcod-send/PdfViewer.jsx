import React, { useCallback, useEffect, useRef, useState } from 'react';
import { pdfEngine } from '../FilePreview.jsx';
import ViewerShell from './ViewerShell.jsx';
import './viewers.css';
import { PdfViewIcon } from './icons.jsx';

// PDF viewer for received PDFs, on the platform's own PDF.js engine (pdfjs-dist, the File Vault's
// file-vault-pdf bundle: eval disabled, no XFA). One page at a time on a canvas, sized to the sheet's
// width × zoom and re-rendered at device pixel density; ←/→ and PageUp/PageDown turn pages.
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

export default function PdfViewer({ file, src, downloadHref, onClose }) {
  const [doc, setDoc] = useState(null);
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [zoom, setZoom] = useState(1);
  const [status, setStatus] = useState({ loading: true, rendering: false, error: '' });
  const [width, setWidth] = useState(0);
  const canvasRef = useRef(null);
  const stageRef = useRef(null);

  useEffect(() => {
    let stopped = false, task;
    (async () => {
      const [engine, response] = await Promise.all([pdfEngine(), fetch(src, { credentials: 'same-origin' })]);
      if (!response.ok) throw new Error('No se pudo descargar el PDF.');
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (stopped) return;
      task = engine.load(bytes);
      const loaded = await task.promise;
      if (!stopped) { setDoc(loaded); setStatus(s => ({ ...s, loading: false })); }
    })().catch(error => { if (!stopped) setStatus({ loading: false, rendering: false, error: error?.message?.startsWith('No se') ? error.message : 'No se pudo mostrar este PDF. Puedes descargarlo.' }); });
    return () => { stopped = true; task?.destroy?.()?.catch?.(() => {}); };
  }, [src]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!doc || !width) return undefined;
    let stopped = false, render;
    setStatus(s => ({ ...s, rendering: true }));
    (async () => {
      const source = await doc.getPage(page);
      if (stopped) return;
      const natural = source.getViewport({ scale: 1 });
      const fit = Math.max(0.2, (width - 32) / natural.width);
      const viewport = source.getViewport({ scale: fit * zoom });
      const density = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(16000000 / (viewport.width * viewport.height)));
      const canvas = canvasRef.current;
      canvas.width = Math.max(1, Math.floor(viewport.width * density));
      canvas.height = Math.max(1, Math.floor(viewport.height * density));
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;
      render = source.render({ canvas, canvasContext: canvas.getContext('2d'), viewport, transform: [density, 0, 0, density, 0, 0] });
      await render.promise;
      if (!stopped) setStatus(s => ({ ...s, rendering: false }));
    })().catch(error => { if (!stopped && error?.name !== 'RenderingCancelledException') setStatus(s => ({ ...s, rendering: false, error: 'No se pudo dibujar esta página.' })); });
    return () => { stopped = true; render?.cancel?.(); };
  }, [doc, page, zoom, width]);

  useEffect(() => { setPageInput(String(page)); stageRef.current?.scrollTo({ top: 0 }); }, [page]);

  const pages = doc?.numPages || 0;
  const go = useCallback(next => setPage(p => Math.min(Math.max(1, typeof next === 'function' ? next(p) : next), pages || 1)), [pages]);

  useEffect(() => {
    const onKey = event => {
      if (event.target instanceof HTMLInputElement) return;
      if (event.key === 'ArrowRight' || event.key === 'PageDown') { event.preventDefault(); go(p => p + 1); }
      if (event.key === 'ArrowLeft' || event.key === 'PageUp') { event.preventDefault(); go(p => p - 1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go]);

  const zoomIndex = ZOOMS.indexOf(zoom);
  const subtitle = [file.path || '', pages ? `${pages} ${pages === 1 ? 'página' : 'páginas'}` : 'PDF'].filter(Boolean).join(', ');

  return <ViewerShell label={`Visor de PDF: ${file.name}`} icon={<PdfViewIcon />} title={file.name} subtitle={subtitle} onClose={onClose}
    actions={<a className="hsv-btn hsv-btn--primary" href={downloadHref} download={file.name}>Descargar</a>}>
    <div className="hpv-toolbar" role="toolbar" aria-label="Controles del PDF">
      <div className="hpv-group">
        <button type="button" className="hsv-icon" aria-label="Página anterior" disabled={!pages || page <= 1} onClick={() => go(p => p - 1)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14.5 6-6 6 6 6" /></svg>
        </button>
        <form className="hpv-page" onSubmit={e => { e.preventDefault(); const n = parseInt(pageInput, 10); if (Number.isFinite(n)) go(n); else setPageInput(String(page)); }}>
          <input aria-label="Ir a la página" inputMode="numeric" value={pageInput} disabled={!pages}
            onChange={e => setPageInput(e.target.value.replace(/\D/g, '').slice(0, 5))} onBlur={() => setPageInput(String(page))} />
          <span>de {pages || '…'}</span>
        </form>
        <button type="button" className="hsv-icon" aria-label="Página siguiente" disabled={!pages || page >= pages} onClick={() => go(p => p + 1)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9.5 6 6 6-6 6" /></svg>
        </button>
      </div>
      <div className="hpv-group">
        <button type="button" className="hsv-icon" aria-label="Alejar" disabled={zoomIndex <= 0} onClick={() => setZoom(ZOOMS[Math.max(0, zoomIndex - 1)])}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12" /></svg>
        </button>
        <button type="button" className="hsv-btn hpv-zoom" onClick={() => setZoom(1)} aria-label="Ajustar al ancho">{Math.round(zoom * 100)} %</button>
        <button type="button" className="hsv-icon" aria-label="Acercar" disabled={zoomIndex >= ZOOMS.length - 1} onClick={() => setZoom(ZOOMS[Math.min(ZOOMS.length - 1, zoomIndex + 1)])}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12M12 6v12" /></svg>
        </button>
      </div>
    </div>
    <div ref={stageRef} className="hpv-stage" tabIndex={0} aria-label={pages ? `Página ${page} de ${pages}` : 'PDF'}>
      {status.loading && <div className="hsv-state" role="status"><span className="hsv-spinner" aria-hidden="true" />Abriendo {file.name}…</div>}
      {status.error && <div className="hsv-state" role="alert">{status.error}</div>}
      <canvas ref={canvasRef} className="hpv-canvas" hidden={status.loading || !!status.error} aria-label={`Página ${page}`} />
      {status.rendering && !status.loading && <span className="hpv-busy" role="status">Dibujando página…</span>}
    </div>
  </ViewerShell>;
}
