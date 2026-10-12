import React, { useCallback, useEffect, useRef, useState } from 'react';
import { reviewApi } from './api.js';
import Canvas from './Canvas.jsx';
import Icon from './Icons.jsx';
import { Thread, threadsOf, when } from './Threads.jsx';
import { find, label } from './tree.js';

// Public review page: whoever holds the link (in the URL fragment, never sent to the server in the URL or in referrers) reads the draft and comments. No editing, no account.
const AUTHOR = 'hashcod-review-author';
const read = () => { try { return localStorage.getItem(AUTHOR) || ''; } catch { return ''; } };
const token = () => decodeURIComponent((location.hash || '').replace(/^#/, ''));

export default function ReviewApp() {
  const [state, setState] = useState('loading'), [error, setError] = useState(''), [view, setView] = useState(null), [comments, setComments] = useState([]);
  const [pageId, setPageId] = useState(null), [selId, setSelId] = useState(null), [device, setDevice] = useState('desktop');
  const [author, setAuthor] = useState(read), [text, setText] = useState(''), [only, setOnly] = useState(false), [busy, setBusy] = useState(false), [note, setNote] = useState('');
  const live = useRef({});

  const load = useCallback(async () => {
    const review = token();
    if (!/^[A-Za-z0-9_-]{43}$/.test(review)) { setState('error'); setError('Este enlace no es válido.'); return; }
    try {
      const out = await reviewApi('view', { review });
      setView(out); setComments(out.comments); setPageId(p => p ?? out.data.pages[0].id); setSelId(s => s ?? out.data.pages[0].root.id); setState('ready');
    } catch (e) { setState('error'); setError(e.status === 404 ? 'Este enlace no es válido o ha caducado. Pide uno nuevo a quien te lo envió.' : e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (state !== 'ready') return undefined; const t = setInterval(() => { if (document.visibilityState === 'visible') reviewApi('view', { review: token() }).then(o => setComments(o.comments)).catch(() => {}); }, 30000); return () => clearInterval(t); }, [state]);

  if (state === 'loading') return <div className="hbd-center" role="status">Cargando la revisión…</div>;
  if (state === 'error') return <div className="hbd-center" role="alert"><p>{error}</p></div>;
  const site = view.data, page = site.pages.find(p => p.id === pageId) ?? site.pages[0], sel = find(page.root, selId) ?? page.root;
  live.current = { page, sel };
  const mine = c => c.page === page.id || (c.node && find(page.root, c.node));
  const threads = threadsOf(comments).filter(t => mine(t) && (!only || t.node === sel.id)).reverse();
  const submit = async (body, parent) => {
    if (!author.trim()) { setNote('Escribe tu nombre para comentar.'); return false; }
    setBusy(true); setNote('');
    try {
      try { localStorage.setItem(AUTHOR, author.trim()); } catch { /* optional */ }
      const out = await reviewApi('comment', { review: token(), author: author.trim(), body, ...(parent ? { parent } : { node: sel.id, page: page.id }) });
      setComments(list => [...list, out.comment]); return true;
    } catch (e) { setNote(e.message); return false; } finally { setBusy(false); }
  };
  return <div className="hbd-review">
    <header className="hbd-top">
      <div className="hbd-title"><strong className="hbd-name-static">{view.name}</strong><small>Revisión · el enlace caduca el {when(view.expiresAt)}{view.canComment ? '' : ' · solo lectura'}</small></div>
      <span className="hbd-grow" />
      <select className="hbd-zoom" aria-label="Página" value={page.id} onChange={e => { const p = site.pages.find(q => q.id === e.target.value); setPageId(p.id); setSelId(p.root.id); }}>{site.pages.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      <div className="hbd-group-box" role="group" aria-label="Tamaño de pantalla">{[['desktop', 'Escritorio'], ['tablet', 'Tablet'], ['mobile', 'Móvil']].map(([k, n]) => <button key={k} type="button" title={n} aria-label={n} data-on={device === k ? 'true' : undefined} aria-pressed={device === k} onClick={() => setDevice(k)}><Icon name={k} size={20} /></button>)}</div>
    </header>
    <div className="hbd-review-body">
      <main className="hbd-main"><Canvas site={site} page={page} selId={sel.id} device={device} zoom="fit" onSelect={setSelId} onDropItem={() => {}} onEditText={() => {}} /></main>
      <aside className="hbd-review-side" aria-label="Comentarios">
        <h2 className="hbd-h2">Comentarios</h2>
        {view.canComment ? <form onSubmit={async e => { e.preventDefault(); if (text.trim() && await submit(text.trim(), null)) setText(''); }}>
          <label className="hbd-field"><span>Tu nombre</span><input type="text" maxLength={40} value={author} onChange={e => setAuthor(e.target.value)} autoComplete="name" /></label>
          <label className="hbd-field"><span>Comentar «{label(sel)}»</span><textarea rows={3} maxLength={500} value={text} onChange={e => setText(e.target.value)} placeholder="Haz clic en un elemento de la página y escribe tu comentario." /></label>
          <button type="submit" className="hbd-primary" disabled={busy || !text.trim()}>Enviar comentario</button>
          {note && <p role="alert" className="hbd-error hbd-small">{note}</p>}
        </form> : <p className="hbd-muted">Este enlace es de solo lectura: puedes ver la página pero no comentar.</p>}
        <label className="hbd-check"><input type="checkbox" checked={only} onChange={e => setOnly(e.target.checked)} /> Solo el elemento seleccionado</label>
        <ul className="hbd-threads">
          {threads.map(t => <Thread key={t.id} thread={t} name={c => c.author} where={t.node && find(page.root, t.node) ? label(find(page.root, t.node)) : null}
            actions={t.node && find(page.root, t.node) ? <button type="button" onClick={() => setSelId(t.node)}>Ver elemento</button> : null} onReply={view.canComment ? body => submit(body, t.id) : undefined} />)}
          {!threads.length && <li><em>Aún no hay comentarios en esta página.</em></li>}
        </ul>
      </aside>
    </div>
  </div>;
}
