import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import LabelInboxIcon from './LabelInboxIcon';
import './label-inbox-tool.css';

// Buzón de etiquetas (docs/LABEL_INBOX.md): las etiquetas que el administrador asignó a ESTA cuenta desde OpencriptG (Etiquetas).
// /api/label-inbox solo devuelve el buzón de la sesión. Las imágenes se muestran con <img> (un SVG en <img> no ejecuta nada) y el
// servidor las sirve aisladas. Lista animada y estados vacíos adaptados de Watermelon UI / Beautiful UI.
const API = '/api/label-inbox';

export async function labelInboxCall(body) {
  const response = await fetch(API, body
    ? { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify(body) }
    : { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) { const e = new Error(data.error || 'No se pudo abrir el buzón.'); e.code = data.code || (response.status === 401 ? 'signin_required' : ''); throw e; }
  return data;
}

const svgUrl = (id, dl) => `${API}?svg=${encodeURIComponent(id)}${dl ? '&dl=1' : ''}`;
function when(t) {
  if (!t) return '';
  const d = Math.max(0, Date.now() / 1000 - t);
  if (d < 60) return 'ahora';
  if (d < 3600) return `hace ${Math.floor(d / 60)} min`;
  if (d < 86400) return `hace ${Math.floor(d / 3600)} h`;
  if (d < 604800) return `hace ${Math.floor(d / 86400)} d`;
  return new Date(t * 1000).toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function LabelInboxTool({ onClose, onUnread }) {
  const reduce = useReducedMotion();
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [signin, setSignin] = useState(false);
  const [view, setView] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const closeRef = useRef(onClose); closeRef.current = onClose;
  const unreadRef = useRef(onUnread); unreadRef.current = onUnread;
  const dialog = useRef(null);

  const apply = useCallback(d => { setItems(d.items || []); setError(''); setSignin(false); unreadRef.current?.(d.unread || 0); }, []);
  const fail = useCallback(e => { if (e.code === 'signin_required') { setSignin(true); setItems([]); } else setError(e.message); }, []);
  const load = useCallback(() => labelInboxCall().then(apply, fail), [apply, fail]);
  const act = async body => { setBusy(true); try { apply(await labelInboxCall(body)); } catch (e) { fail(e); } finally { setBusy(false); } };

  useEffect(() => {
    load();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.current?.focus();
    return () => { document.body.style.overflow = previous; };
  }, [load]);
  useEffect(() => {
    const onKey = event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (view) { setView(null); setConfirmDel(false); } else closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view]);

  const current = view && items ? items.find(x => x.id === view) : null;
  useEffect(() => { if (view && items && !current) setView(null); }, [view, items, current]);
  const unread = items ? items.filter(x => !x.read).length : 0;
  const openItem = it => { setView(it.id); setConfirmDel(false); if (!it.read) act({ action: 'read', id: it.id }); };

  let content;
  if (signin) content = <div className="lbx-state"><LabelInboxIcon size={38} /><strong>Inicia sesión</strong><span>Tu buzón es personal: entra con tu cuenta para ver las etiquetas que te asignen.</span></div>;
  else if (error && !items) content = <div className="lbx-state is-error" role="alert"><strong>No se pudo abrir el buzón</strong><span>{error}</span><button type="button" className="lbx-btn" onClick={() => { setError(''); load(); }}>Reintentar</button></div>;
  else if (items === null) content = <div className="lbx-list" role="status" aria-label="Cargando etiquetas">{[0, 1, 2].map(i => <div key={i} className="lbx-skel"><i className="lbx-skel-thumb" /><span><i style={{ width: '68%' }} /><i style={{ width: '42%' }} /></span></div>)}</div>;
  else if (!items.length) content = <div className="lbx-state"><LabelInboxIcon size={38} /><strong>Tu buzón está vacío</strong><span>Cuando te asignen una etiqueta, aparecerá aquí.</span></div>;
  else if (current) content = <div className="lbx-view">
    <div className="lbx-paper"><img src={svgUrl(current.id)} alt={`Etiqueta ${current.ref}`} /></div>
    <p className="lbx-meta"><code>{current.ref}</code> · recibida {when(current.sentAt)}{current.note ? ` · ${current.note}` : ''}</p>
    <div className="lbx-actions">
      <a className="lbx-btn is-primary" href={svgUrl(current.id, true)} download><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v3h16v-3" /></svg>Descargar SVG</a>
      {confirmDel
        ? <><button type="button" className="lbx-btn is-danger-solid" disabled={busy} onClick={() => { const id = current.id; setView(null); setConfirmDel(false); act({ action: 'delete', id }); }}>Sí, eliminar</button>
            <button type="button" className="lbx-btn" onClick={() => setConfirmDel(false)}>Cancelar</button></>
        : <button type="button" className="lbx-btn is-danger" disabled={busy} onClick={() => setConfirmDel(true)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>Eliminar</button>}
    </div>
  </div>;
  else content = <ul className="lbx-list" role="list">
    <AnimatePresence initial={false}>
      {items.map(it => <motion.li key={it.id} layout={!reduce} initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={reduce ? undefined : { opacity: 0, x: -12 }} transition={{ duration: .18 }}>
        <button type="button" className={'lbx-item' + (it.read ? ' is-read' : '')} onClick={() => openItem(it)}>
          <img className="lbx-thumb" src={svgUrl(it.id)} alt="" loading="lazy" decoding="async" />
          <span className="lbx-txt"><strong>{it.title || `Etiqueta ${it.ref}`}</strong><span><code>{it.ref}</code> · {when(it.sentAt)}</span>{it.note && <span>{it.note}</span>}</span>
          {!it.read && <span className="lbx-dot" aria-label="Sin leer" />}
        </button>
      </motion.li>)}
    </AnimatePresence>
  </ul>;

  return createPortal(<div className="lbx-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
    <motion.section id="d5LabelInboxTool" ref={dialog} tabIndex={-1} className="lbx" role="dialog" aria-modal="true" aria-labelledby="lbxTitle"
      initial={reduce ? false : { opacity: 0, y: 14, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: .22, ease: [.2, .8, .2, 1] }}>
      <header className="lbx-head">
        {current
          ? <button type="button" className="lbx-icon" aria-label="Volver a la lista" onClick={() => { setView(null); setConfirmDel(false); }}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg></button>
          : <span className="lbx-badge-icon" aria-hidden="true"><LabelInboxIcon size={22} /></span>}
        <div><h2 id="lbxTitle">{current ? (current.title || `Etiqueta ${current.ref}`) : 'Buzón de etiquetas'}</h2>
          <p>{current ? 'Etiqueta asignada a tu cuenta' : items && items.length ? `${items.length} ${items.length === 1 ? 'etiqueta' : 'etiquetas'}${unread ? ` · ${unread} sin leer` : ''}` : 'Etiquetas asignadas a tu cuenta'}</p></div>
        {!current && unread > 0 && <button type="button" className="lbx-link" disabled={busy} onClick={() => act({ action: 'read-all' })}>Marcar todo leído</button>}
        <button type="button" className="lbx-close" aria-label="Cerrar" onClick={onClose}>×</button>
      </header>
      <div className="lbx-body">{content}</div>
      {error && items && <p className="lbx-error" role="alert">{error}</p>}
      <footer className="lbx-foot">Solo tú ves las etiquetas de este buzón. Las asigna el administrador desde OpencriptG.</footer>
    </motion.section>
  </div>, document.body);
}
