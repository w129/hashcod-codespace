import React, { useEffect, useRef, useState } from 'react';
import { renderDocument } from '../../supabase/functions/hashcod-shared-cloud/builder-model.ts';
import { unlockStorage } from './api.js';
import { Thread, threadsOf, when as whenShort } from './Threads.tsx';

export const mib = bytes => (bytes / 1048576).toLocaleString('es', { maximumFractionDigits: 2 }) + ' MiB';
const when = iso => { try { return new Date(iso).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' }); } catch { return ''; } };

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children?: React.ReactNode; wide?: boolean }) {
  const ref = useRef(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null; ref.current?.focus();
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('keydown', onKey, true); prev?.focus?.(); };
  }, [onClose]);
  return <div className="hbd-overlay" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="hbd-modal" data-wide={wide ? 'true' : undefined} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
      <header><h2>{title}</h2><button type="button" aria-label="Cerrar" onClick={onClose}>×</button></header>
      {children}
    </div>
  </div>;
}

export function SitesDialog({ sites, currentId, onOpen, onCreate, onDelete, onImport, onClose, busy }) {
  const [confirm, setConfirm] = useState('');
  const file = useRef(null);
  return <Modal title="Mis sitios" onClose={onClose}>
    <ul className="hbd-list">
      {sites.map(s => <li key={s.id} data-current={s.id === currentId ? 'true' : undefined}>
        <div><strong>{s.name}</strong><small>{s.pages} {s.pages === 1 ? 'página' : 'páginas'} · {mib(s.size)} · editado {when(s.updatedAt)}{s.publishedAt ? ' · publicado' : ''}</small></div>
        <span>
          <button type="button" disabled={busy || s.id === currentId} onClick={() => onOpen(s.id)}>{s.id === currentId ? 'Abierto' : 'Abrir'}</button>
          {confirm === s.id
            ? <button type="button" className="hbd-danger" disabled={busy} onClick={() => { setConfirm(''); onDelete(s.id); }}>Confirmar borrado</button>
            : <button type="button" disabled={busy} onClick={() => setConfirm(s.id)} aria-label={`Borrar ${s.name}`}>Borrar</button>}
        </span>
      </li>)}
      {!sites.length && <li><em>Aún no tienes sitios.</em></li>}
    </ul>
    <footer>
      <button type="button" className="hbd-primary" disabled={busy || sites.length >= 20} onClick={onCreate}>Nuevo sitio</button>
      <button type="button" disabled={busy || sites.length >= 20} onClick={() => file.current?.click()}>Importar copia (.json)</button>
      <input ref={file} type="file" accept="application/json,.json" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onImport(f); }} />
      <small>{sites.length} de 20 sitios. Cada sitio cuenta para tu almacenamiento.</small>
    </footer>
  </Modal>;
}

export function VersionsDialog({ meta, info, onPublish, onRestore, onClose, busy }) {
  const [confirm, setConfirm] = useState(null);
  const rows = [...(info.published ? [{ key: 'published', label: 'Publicada actualmente', at: meta.publishedAt, pages: info.published.pages }] : []),
    ...info.versions.map(v => ({ key: v.index, label: `Versión anterior ${v.index + 1}`, at: v.at, pages: v.pages }))];
  return <Modal title="Publicar y versiones" onClose={onClose}>
    <p>«Publicar» guarda una versión estable del borrador (las tres anteriores se conservan). Los sitios se exportan como HTML o ZIP desde «Exportar»: no se alojan públicamente en Hashcod.</p>
    <ul className="hbd-list">
      {rows.map(r => <li key={r.key}>
        <div><strong>{r.label}</strong><small>{r.at ? when(r.at) : ''} · {r.pages} {r.pages === 1 ? 'página' : 'páginas'}</small></div>
        <span>{confirm === r.key
          ? <button type="button" className="hbd-danger" disabled={busy} onClick={() => { setConfirm(null); onRestore(r.key); }}>Reemplaza el borrador</button>
          : <button type="button" disabled={busy} onClick={() => setConfirm(r.key)}>Restaurar</button>}</span>
      </li>)}
      {!rows.length && <li><em>Todavía no has publicado.</em></li>}
    </ul>
    <footer><button type="button" className="hbd-primary" disabled={busy} onClick={onPublish}>Publicar borrador actual</button></footer>
  </Modal>;
}

export function UnlockDialog({ storage, onUnlocked, onClose }) {
  const [token, setToken] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false), [done, setDone] = useState('');
  const submit = async e => {
    e.preventDefault(); if (busy) return; setBusy(true); setError('');
    try { const r = await unlockStorage(token.trim()); setDone(`Almacenamiento ampliado: ${mib(r.allowed ?? 0)} en total.`); setToken(''); onUnlocked(r); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return <Modal title="Almacenamiento agotado" onClose={onClose}>
    <p>Has usado {storage ? `${mib(storage.used)} de ${mib(storage.allowed)}` : 'todo tu almacenamiento incluido'}. Tus cambios de hoy siguen aquí en el navegador, pero no se guardarán en la nube hasta que liberes espacio (borra sitios o archivos) o pagues más espacio.</p>
    {storage?.reference && <p>Tu referencia de pago: <code>{storage.reference}</code></p>}
    <form onSubmit={submit}>
      <label className="hbd-field"><span>Token Biscuit recibido tras el pago</span><textarea rows={4} value={token} onChange={e => setToken(e.target.value)} spellCheck={false} autoComplete="off" /></label>
      {error && <p role="alert" className="hbd-error">{error}</p>}{done && <p role="status" className="hbd-ok">{done}</p>}
      <footer><button type="submit" className="hbd-primary" disabled={busy || token.trim().length < 40}>Desbloquear</button><button type="button" onClick={onClose}>{done ? 'Seguir editando' : 'Cerrar'}</button></footer>
    </form>
  </Modal>;
}

export function PreviewDialog({ site, page, onClose }) {
  const [device, setDevice] = useState('desktop');
  const width = { desktop: '100%', tablet: '820px', mobile: '390px' }[device];
  return <Modal title={`Vista previa · ${page.name}`} onClose={onClose} wide>
    <div className="hbd-states">{[['desktop', 'Escritorio'], ['tablet', 'Tablet'], ['mobile', 'Móvil']].map(([k, n]) => <button key={k} type="button" data-on={device === k ? 'true' : undefined} onClick={() => setDevice(k)}>{n}</button>)}</div>
    <div className="hbd-preview"><iframe title="Vista previa" sandbox="allow-scripts allow-presentation" allow="fullscreen" srcDoc={renderDocument(site, page)} style={{ width }} /></div>
  </Modal>;
}

export function PagesDialog({ site, pageId, onClose, onPick, onAdd, onDuplicate, onRemove, onPatch, onSites }) {
  const page = site.pages.find(p => p.id === pageId) ?? site.pages[0];
  const slug = v => { const s = v.toLowerCase().replace(/[^a-z0-9-]/g, '').replace(/^-+/, ''); if (s && !site.pages.some(p => p.id !== page.id && p.slug === s)) onPatch(page.id, { slug: s }); };
  return <Modal title="Páginas del sitio" onClose={onClose}>
    <ul className="hbd-list">{site.pages.map(p => <li key={p.id} data-current={p.id === page.id ? 'true' : undefined}>
      <div><strong>{p.name}</strong><small>{p.slug}.html</small></div>
      <span><button type="button" disabled={p.id === page.id} onClick={() => onPick(p.id)}>{p.id === page.id ? 'Abierta' : 'Abrir'}</button>
        <button type="button" aria-label={`Duplicar ${p.name}`} onClick={() => onDuplicate(p.id)}>Duplicar</button>
        <button type="button" aria-label={`Eliminar ${p.name}`} disabled={site.pages.length < 2} onClick={() => onRemove(p.id)}>Eliminar</button></span></li>)}</ul>
    <h3 className="hbd-h3">Ajustes de «{page.name}»</h3>
    <label className="hbd-field"><span>Nombre</span><input value={page.name} maxLength={80} onChange={e => onPatch(page.id, { name: e.target.value })} /></label>
    <label className="hbd-field"><span>Archivo (slug)</span><input value={page.slug} maxLength={60} onChange={e => slug(e.target.value)} /></label>
    <label className="hbd-field"><span>Título SEO</span><input value={page.title} maxLength={120} onChange={e => onPatch(page.id, { title: e.target.value })} /></label>
    <label className="hbd-field"><span>Descripción</span><textarea rows={2} value={page.description} maxLength={300} onChange={e => onPatch(page.id, { description: e.target.value })} /></label>
    <footer><button type="button" className="hbd-primary" disabled={site.pages.length >= 20} onClick={onAdd}>Añadir página</button><button type="button" onClick={onSites}>Mis sitios…</button><button type="button" onClick={onClose}>Listo</button></footer>
  </Modal>;
}

export function HelpDialog({ onClose }) {
  const rows = [['Ctrl + Z / Ctrl + Y', 'Deshacer / rehacer'], ['Ctrl + S', 'Guardar ahora'], ['Ctrl + D', 'Duplicar el elemento'], ['Supr', 'Eliminar el elemento'], ['Doble clic', 'Editar el texto en el panel'], ['Arrastrar', 'Mover elementos o soltar nuevos en el lienzo']];
  return <Modal title="Ayuda y atajos" onClose={onClose}>
    <p>El lienzo es la página real: elige un elemento, cámbialo a la derecha y usa los botones de pantalla (escritorio, tablet, móvil) para ver y ajustar cada tamaño. El borrador se guarda solo.</p>
    <table className="hbd-keys"><tbody>{rows.map(([k, v]) => <tr key={k}><th scope="row"><kbd>{k}</kbd></th><td>{v}</td></tr>)}</tbody></table>
    <footer><button type="button" className="hbd-primary" onClick={onClose}>Entendido</button></footer>
  </Modal>;
}

/** Owner's review panel: threaded comments on elements, and the links that let people without an account read the draft and comment. */
export function CommentsDialog({ comments, shares, selectedLabel, canComment, whereOf, onAdd, onDone, onDelete, onGo, onShareCreate, onShareRevoke, onClose, busy }) {
  const [tab, setTab] = useState('comments'), [text, setText] = useState(''), [filter, setFilter] = useState('open');
  const [label, setLabel] = useState(''), [days, setDays] = useState<number | string>(14), [allow, setAllow] = useState(true), [fresh, setFresh] = useState(null), [copied, setCopied] = useState(false);
  const threads = threadsOf(comments).filter(t => filter === 'all' || (filter === 'open' ? !t.done : t.done)).reverse();
  const create = async e => { e.preventDefault(); const out = await onShareCreate({ label, days: Number(days), canComment: allow }); if (out) { setFresh(`${location.origin}/builder-review/#${out.token}`); setLabel(''); setCopied(false); } };
  const copy = async () => { try { await navigator.clipboard.writeText(fresh); setCopied(true); } catch { setCopied(false); } };
  return <Modal title="Comentarios y revisión" onClose={onClose} wide>
    <div className="hbd-tabs hbd-tabs-line" role="tablist">{[['comments', 'Comentarios'], ['links', 'Enlaces de revisión']].map(([k, n]) => <button key={k} type="button" role="tab" aria-selected={tab === k} data-on={tab === k ? 'true' : undefined} onClick={() => setTab(k)}>{n}</button>)}</div>
    {tab === 'comments' && <>
      <form onSubmit={e => { e.preventDefault(); if (text.trim()) { onAdd(text.trim(), null); setText(''); } }}>
        <label className="hbd-field"><span>Comentar «{selectedLabel}»</span><textarea rows={2} maxLength={500} value={text} onChange={e => setText(e.target.value)} placeholder="Escribe una nota. Usa @nombre para mencionar a alguien." /></label>
        <button type="submit" className="hbd-primary" disabled={!text.trim() || !canComment || busy}>Añadir comentario</button>{!canComment && <small className="hbd-muted"> Máximo 400 comentarios por sitio.</small>}
      </form>
      <div className="hbd-states" role="group" aria-label="Filtro">{[['open', 'Abiertos'], ['done', 'Resueltos'], ['all', 'Todos']].map(([k, n]) => <button key={k} type="button" data-on={filter === k ? 'true' : undefined} onClick={() => setFilter(k)}>{n}</button>)}</div>
      <ul className="hbd-threads">
        {threads.map(t => <Thread key={t.id} thread={t} name={c => (c.byOwner ? 'Tú' : c.author)} where={whereOf(t)} onReply={body => onAdd(body, t.id)}
          actions={<><button type="button" onClick={() => onGo(t)}>Ir al elemento</button><button type="button" disabled={busy} onClick={() => onDone(t.id, !t.done)}>{t.done ? 'Reabrir' : 'Resolver'}</button><button type="button" className="hbd-danger" disabled={busy} aria-label="Eliminar comentario" onClick={() => onDelete(t.id)}>Eliminar</button></>} />)}
        {!threads.length && <li><em>No hay comentarios {filter === 'open' ? 'abiertos' : filter === 'done' ? 'resueltos' : ''}.</em></li>}
      </ul>
    </>}
    {tab === 'links' && <>
      <p className="hbd-muted">Un enlace de revisión deja a quien lo tenga ver el <strong>borrador</strong> y comentar, sin cuenta y sin poder editar. Caduca solo y se puede revocar. Los comentarios no salen en la página exportada.</p>
      <form onSubmit={create} className="hbd-share-form">
        <label className="hbd-field"><span>Para quién (opcional)</span><input type="text" maxLength={60} value={label} onChange={e => setLabel(e.target.value)} placeholder="Cliente, diseñador…" /></label>
        <label className="hbd-field"><span>Caduca en</span><select value={days} onChange={e => setDays(e.target.value)}>{[[1, '1 día'], [7, '7 días'], [14, '14 días'], [30, '30 días'], [60, '60 días']].map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>
        <label className="hbd-check"><input type="checkbox" checked={allow} onChange={e => setAllow(e.target.checked)} /> Puede comentar (si no, solo lee)</label>
        <button type="submit" className="hbd-primary" disabled={busy}>Crear enlace</button>
      </form>
      {fresh && <div className="hbd-fresh" role="status"><p><strong>Copia el enlace ahora:</strong> por seguridad no se vuelve a mostrar.</p>{/^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname) && <p className="hbd-error">Estás en la edición de escritorio: este enlace apunta a tu propio equipo y nadie más podrá abrirlo. Para revisar con otras personas crea el enlace desde la plataforma en línea.</p>}<input type="text" readOnly value={fresh} aria-label="Enlace de revisión" onFocus={e => e.target.select()} /><button type="button" onClick={copy}>{copied ? 'Copiado' : 'Copiar'}</button></div>}
      <ul className="hbd-list">
        {shares.map(s => <li key={s.id}><div><strong>{s.label || 'Enlace sin nombre'}</strong><small>{s.revoked ? 'Revocado' : s.expired ? 'Caducado' : `Activo hasta ${whenShort(s.expiresAt)}`} · {s.canComment ? 'puede comentar' : 'solo lectura'}</small></div>
          <span>{!s.revoked && !s.expired && <button type="button" className="hbd-danger" disabled={busy} onClick={() => onShareRevoke(s.id)}>Revocar</button>}</span></li>)}
        {!shares.length && <li><em>Aún no has creado enlaces.</em></li>}
      </ul>
    </>}
    <footer><button type="button" onClick={onClose}>Cerrar</button></footer>
  </Modal>;
}
