import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DiffViewer } from './DiffViewer';
import FileTree from './FileTree';
import { getPanes, subscribePanes } from './hatch-pane-registry';
import './hatch-share-dialog.css';
import { useTust } from './TustContext';
import TustShareDialog from './TustShareDialog';
import { slugify, callShareApi } from './hatch-share-api';
import useShareDialogFocus from './useShareDialogFocus';

// The "AppShell"-style share window: a real FileTree in the sidebar (every Hatch Command pane, grouped
// into Core/Languages — not just the one tablet whose Share button was clicked), the selected file's
// diff shown in "page content", and a link button that creates a public, no-account-needed snapshot
// page at /<name>. Creating a link needs Hashcod Pro (enforced by the server; this dialog only reflects
// that).

function SparkleMark() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <path d="m29.707 2.293a1.002 1.002 0 0 0 -1.0009-.2491l-26 8a1 1 0 0 0 -.1534 1.8506l7.3556 3.6778-.8983 6.2861a1 1 0 0 0 .99 1.1416.9818.9818 0 0 0 .1416-.01l6.2863-.898 3.6776 7.3551a1 1 0 0 0 .8945.5529c.0278 0 .0552-.001.083-.0029a1.0012 1.0012 0 0 0 .8731-.7032l8-26a.9982.9982 0 0 0 -.2491-1.0009zm-13.291 17.78-3.5876.5125 9.738-9.738zm-4.4892-4.489 9.2255-6.15-9.738 9.738z" />
    </svg>
  );
}

function LinkMark() {
  return (
    <svg viewBox="0 0 512.092 512.092" aria-hidden="true" focusable="false">
      <path d="M312.453,199.601c-6.066-6.102-12.792-11.511-20.053-16.128c-19.232-12.315-41.59-18.859-64.427-18.859c-31.697-0.059-62.106,12.535-84.48,34.987L34.949,308.23c-22.336,22.379-34.89,52.7-34.91,84.318c-0.042,65.98,53.41,119.501,119.39,119.543c31.648,0.11,62.029-12.424,84.395-34.816l89.6-89.6c1.628-1.614,2.537-3.816,2.524-6.108c-0.027-4.713-3.87-8.511-8.583-8.484h-3.413c-18.72,0.066-37.273-3.529-54.613-10.581c-3.195-1.315-6.867-0.573-9.301,1.877l-64.427,64.512c-20.006,20.006-52.442,20.006-72.448,0c-20.006-20.006-20.006-52.442,0-72.448l108.971-108.885c19.99-19.965,52.373-19.965,72.363,0c13.472,12.679,34.486,12.679,47.957,0c5.796-5.801,9.31-13.495,9.899-21.675C322.976,216.108,319.371,206.535,312.453,199.601z" />
      <path d="M477.061,34.993c-46.657-46.657-122.303-46.657-168.96,0l-89.515,89.429c-2.458,2.47-3.167,6.185-1.792,9.387c1.359,3.211,4.535,5.272,8.021,5.205h3.157c18.698-0.034,37.221,3.589,54.528,10.667c3.195,1.315,6.867,0.573,9.301-1.877l64.256-64.171c20.006-20.006,52.442-20.006,72.448,0c20.006,20.006,20.006,52.442,0,72.448l-80.043,79.957l-0.683,0.768l-27.989,27.819c-19.99,19.965-52.373,19.965-72.363,0c-13.472-12.679-34.486-12.679-47.957,0c-5.833,5.845-9.35,13.606-9.899,21.845c-0.624,9.775,2.981,19.348,9.899,26.283c9.877,9.919,21.433,18.008,34.133,23.893c1.792,0.853,3.584,1.536,5.376,2.304c1.792,0.768,3.669,1.365,5.461,2.048c1.792,0.683,3.669,1.28,5.461,1.792l5.035,1.365c3.413,0.853,6.827,1.536,10.325,2.133c4.214,0.626,8.458,1.025,12.715,1.195h5.973h0.512l5.12-0.597c1.877-0.085,3.84-0.512,6.059-0.512h2.901l5.888-0.853l2.731-0.512l4.949-1.024h0.939c20.961-5.265,40.101-16.118,55.381-31.403l108.629-108.629C523.718,157.296,523.718,81.65,477.061,34.993z" />
    </svg>
  );
}

function CheckMark() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6" /></svg>;
}

function buildTree(panes) {
  const core = panes.filter((p) => p.group === 'core');
  const languages = panes.filter((p) => p.group === 'languages');
  const tree = [];
  if (core.length) tree.push({ name: 'Core', children: core.map((p) => ({ name: p.filename, id: p.id })) });
  if (languages.length) tree.push({ name: 'Languages', children: languages.map((p) => ({ name: p.filename, id: p.id })) });
  return tree;
}

export default function HatchShareDialog({ openId, onClose, stackMode = false }: { openId?: any; onClose: () => void; stackMode?: boolean }) {
  const [stack, setStack] = useState(stackMode);
  return stack ? <TustShareDialog onClose={onClose} /> : <SingleHatchShareDialog openId={openId} onClose={onClose} onStack={() => setStack(true)} />;
}

function SingleHatchShareDialog({ openId, onClose, onStack }) {
  const tust = useTust();
  const [panes, setPanes] = useState(() => getPanes());
  useEffect(() => subscribePanes(() => setPanes(getPanes())) as () => void, []);
  const tree = useMemo(() => buildTree(panes), [panes]);

  const [selectedId, setSelectedId] = useState(openId);
  const selected = panes.find((p) => p.id === selectedId) ?? panes.find((p) => p.id === openId) ?? panes[0] ?? null;

  const [name, setName] = useState(() => slugify(selected?.label || selected?.filename));
  const [status, setStatus] = useState('idle'); // idle | creating | created | taken | error
  const [error, setError] = useState('');
  const [shareUrl, setShareUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const rootRef = useRef(null);
  const copyTimerRef = useRef(null);
  const busyRef = useRef(false);
  const requestRef = useRef(null);
  const aliveRef = useRef(true);

  useShareDialogFocus(rootRef, onClose, busyRef);
  useEffect(() => { aliveRef.current = true; return () => { aliveRef.current = false; requestRef.current?.abort(); tust.setBusy(false); }; }, []);

  useEffect(() => () => { if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current); }, []);

  function selectPane(id) {
    if (busyRef.current || id === selectedId) return;
    setSelectedId(id);
    setStatus('idle'); setError(''); setShareUrl('');
    const pane = panes.find((p) => p.id === id);
    setName(slugify(pane?.label || pane?.filename));
  }

  async function createLink() {
    if (!selected || selected.ready === false || busyRef.current) return;
    busyRef.current = true; tust.setBusy(true);
    const slug = slugify(name);
    if (slug !== name) setName(slug);
    setStatus('creating');
    setError('');
    const controller = new AbortController(); requestRef.current = controller;
    const { ok, status: httpStatus, data } = await callShareApi({
      action: 'create', slug, code: selected.code, oldCode: selected.originalCode,
      lang: selected.lang, filename: selected.filename, label: selected.label,
    }, controller.signal);
    requestRef.current = null;
    if (!aliveRef.current) return;
    busyRef.current = false; tust.setBusy(false);
    if (ok) {
      setShareUrl(data.url || '');
      setStatus('created');
      return;
    }
    if (httpStatus === 403) {
      window.dispatchEvent(new CustomEvent('hashcod:pro-required'));
      setStatus('error');
      setError(data.error || 'Compartir un enlace requiere Premium+.');
      return;
    }
    if (data.code === 'slug_taken') {
      setStatus('taken');
      setError(data.error || 'Ese nombre ya está en uso.');
      return;
    }
    setStatus('error');
    setError(data.error || 'No se pudo crear el enlace. Intenta de nuevo.');
  }

  async function copyLink() {
    try { await navigator.clipboard.writeText(shareUrl); } catch { return; }
    setCopied(true);
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 1400);
  }

  return createPortal(
    <div className="hsd-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busyRef.current) onClose(); }}>
      <section ref={rootRef} className="hsd-shell" role="dialog" aria-modal="true" aria-label="Compartir tablilla de código">
        <aside className="hsd-sidebar">
          <div className="hsd-sidebar-head">Sidebar</div>
          <div className="hsd-sidebar-content" inert={status === 'creating' ? true : undefined}>
            {tree.length > 0
              ? <FileTree tree={tree} selectedId={selectedId} onSelect={selectPane} defaultExpandedDepth={1} />
              : <p className="hsd-sidebar-empty">Sin tablillas</p>}
          </div>
        </aside>
        <div className="hsd-content">
          <header className="hsd-content-header">
            <span className="hsd-name-icon" aria-hidden="true"><SparkleMark /></span>
            <input
              className="hsd-content-name"
              value={name}
              disabled={status === 'creating'}
              onChange={(event) => { setName(event.target.value); if (status !== 'idle' && status !== 'creating') setStatus('idle'); }}
              onBlur={(event) => setName(slugify(event.target.value))}
              maxLength={40}
              aria-label="Nombre del enlace compartido"
              placeholder="nombre-del-enlace"
            />
            <button
              type="button"
              className={`hsd-link-button${status === 'created' ? ' is-done' : ''}`}
              onClick={status === 'created' ? copyLink : createLink}
              disabled={status === 'creating' || !selected || selected.ready === false}
              aria-label={status === 'created' ? (copied ? 'Enlace copiado' : 'Copiar enlace') : 'Crear enlace para compartir'}
              title={status === 'created' ? 'Copiar enlace' : 'Crear enlace para compartir'}
            >
              {status === 'created' ? (copied ? <CheckMark /> : <LinkMark />) : <LinkMark />}
            </button>
            <button type="button" className="hsd-close" aria-label="Cerrar" disabled={status === 'creating'} onClick={onClose}>×</button>
          </header>
          <div className="hsd-page">
            <h2 className="hsd-page-title">Page content</h2>
            {tust.ids.length > 0 && <button type="button" className="tust-enter-stack" disabled={status === 'creating'} onClick={onStack}>Compartir pila seleccionada ({tust.ids.length})</button>}
            {status === 'creating' && <p className="hsd-status">Creando enlace…</p>}
            {(status === 'taken' || status === 'error') && error && <p className="hsd-error" role="alert">{error}</p>}
            {status === 'created' && shareUrl && (
              <div className="hsd-result">
                <input className="hsd-result-url" value={shareUrl} readOnly onFocus={(event) => event.target.select()} aria-label="Enlace para compartir" />
                <button type="button" className="hsd-result-copy" onClick={copyLink}>{copied ? 'Copiado' : 'Copiar'}</button>
              </div>
            )}
            {selected && (
              <DiffViewer oldCode={selected.originalCode} newCode={selected.code} oldTitle={selected.filename} newTitle={selected.filename} className="hsd-diff" />
            )}
          </div>
        </div>
      </section>
    </div>,
    document.body,
  );
}

export { SparkleMark };
