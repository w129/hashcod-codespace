import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import './sherlock-tool.css';

// Sherlock (github.com/sherlock-project/sherlock, MIT): «¿en qué redes existe este nombre de usuario?». The original CLI runs on
// the server in a background job (/api/sherlock); this panel starts it, follows its progress and lists the accounts found as
// they appear. Palette from the project's logo (navy cap #383C4A, cream face #FDEB96, pipe brown #9A785A); progress bar and
// result cards adapted from Watermelon UI's animated list and Beautiful UI's progress patterns.
const API = '/api/sherlock';
const SOURCE = 'https://github.com/sherlock-project/sherlock';

async function call(json, query = '') {
  const response = await fetch(API + query, json ? { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify(json) }
    : { credentials: 'same-origin', headers: { Accept: 'application/json' }, cache: 'no-store' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) { const e = new Error(data.error || 'No se pudo hablar con Sherlock.'); e.code = data.code; throw e; }
  return data;
}
const hostOf = url => { try { return new URL(url).host.replace(/^www\./, ''); } catch { return url; } };
const csvCell = v => `"${String(v).replace(/"/g, '""')}"`;

export default function SherlockTool({ onClose, onPublish }) {
  const reduce = useReducedMotion();
  const [available, setAvailable] = useState(null);
  const [job, setJob] = useState(null);
  const [username, setUsername] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('');
  const [saved, setSaved] = useState('');
  const closeRef = useRef(onClose); closeRef.current = onClose;
  const dialog = useRef(null);

  useEffect(() => {
    call().then(d => { setAvailable(d.available); setJob(d.job); if (d.job) setUsername(d.job.username); }).catch(e => { setAvailable(false); setError(e.message); });
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = event => { if (event.key === 'Escape' && !event.defaultPrevented) closeRef.current(); };
    window.addEventListener('keydown', onKey);
    dialog.current?.focus();
    return () => { document.body.style.overflow = previous; window.removeEventListener('keydown', onKey); };
  }, []);

  const running = job?.status === 'running';
  useEffect(() => {                                   // follow a running search
    if (!running) return undefined;
    let alive = true;
    const timer = setInterval(() => call(null, '?job=' + encodeURIComponent(job.id)).then(d => alive && setJob(d.job)).catch(() => {}), 1500);
    return () => { alive = false; clearInterval(timer); };
  }, [running, job?.id]);

  const start = async event => {
    event.preventDefault();
    setBusy(true); setError(''); setSaved(''); setFilter('');
    try { const d = await call({ action: 'start', username: username.trim() }); setJob(d.job); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const found = job?.found || [];
  const shown = useMemo(() => { const f = filter.trim().toLowerCase(); return f ? found.filter(r => r.site.toLowerCase().includes(f) || r.url.toLowerCase().includes(f)) : found; }, [found, filter]);
  const percent = job?.total ? Math.min(100, Math.round(job.checked / job.total * 100)) : running ? 4 : 100;
  const save = async () => {
    if (!onPublish || !found.length) return;
    const text = ['sitio,enlace', ...found.map(r => `${csvCell(r.site)},${csvCell(r.url)}`)].join('\n') + '\n';
    setSaved('saving');
    try { const ok = await onPublish(new File([text], `sherlock-${job.username}.csv`, { type: 'text/csv' })); setSaved(ok === false ? 'error' : 'ok'); }
    catch { setSaved('error'); }
  };
  const copy = async () => { try { await navigator.clipboard.writeText(found.map(r => r.url).join('\n')); setSaved('copied'); } catch { setSaved('error'); } };

  return createPortal(<div className="shk-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
    <motion.section id="d5SherlockTool" ref={dialog} tabIndex={-1} className="shk" role="dialog" aria-modal="true" aria-labelledby="shkTitle"
      initial={reduce ? false : { opacity: 0, y: 14, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: .22, ease: [.2, .8, .2, 1] }}>
      <header className="shk-head">
        <img src="/assets/sherlock/sherlock-logo-96.png" alt="" width="44" height="44" />
        <div><h2 id="shkTitle">Sherlock</h2><p>Busca un nombre de usuario en más de 400 redes sociales</p></div>
        <button type="button" className="shk-close" aria-label="Cerrar" onClick={onClose}>×</button>
      </header>
      <form className="shk-search" onSubmit={start}>
        <label htmlFor="shkUser" className="shk-sr">Nombre de usuario</label>
        <span className="shk-at" aria-hidden="true">@</span>
        <input id="shkUser" value={username} onChange={e => setUsername(e.target.value)} required maxLength={40} pattern="[A-Za-z0-9_.][A-Za-z0-9_.\-]{0,39}"
          placeholder="nombre_de_usuario" autoComplete="off" spellCheck="false" disabled={running || available === false} />
        <button type="submit" className="shk-go" disabled={busy || running || available === false}>{running ? 'Buscando…' : 'Buscar'}</button>
      </form>
      {error && <p className="shk-error" role="alert">{error}</p>}
      {available === false && !error && <p className="shk-error" role="alert">Sherlock no está instalado en este servidor.</p>}
      {job && <div className="shk-run" aria-live="polite">
        <div className="shk-progress-head">
          <span><b>@{job.username}</b> · {running ? `revisando ${job.checked}${job.total ? ` de ${job.total}` : ''} redes` : job.status === 'interrupted' ? 'búsqueda interrumpida' : job.status === 'failed' ? 'no se pudo buscar' : `${job.checked} redes revisadas`}</span>
          <span className="shk-count">{found.length} {found.length === 1 ? 'cuenta' : 'cuentas'}</span>
        </div>
        <div className="shk-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label="Progreso de la búsqueda">
          <motion.span className={running ? 'is-running' : ''} animate={{ width: percent + '%' }} transition={{ duration: reduce ? 0 : .4 }} />
        </div>
        {job.error && <p className="shk-note">{job.error}</p>}
        {found.length > 8 && <input className="shk-filter" value={filter} onChange={e => setFilter(e.target.value)} placeholder="Filtrar resultados…" aria-label="Filtrar resultados" />}
        {found.length > 0 ? <ul className="shk-results">
          <AnimatePresence initial={false}>
            {shown.map(r => <motion.li key={r.site + r.url} layout={!reduce} initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={reduce ? undefined : { opacity: 0 }} transition={{ duration: .18 }}>
              <a href={r.url} target="_blank" rel="noopener noreferrer nofollow"><b>{r.site}</b><span>{hostOf(r.url)}</span><i aria-hidden="true">↗</i></a>
            </motion.li>)}
          </AnimatePresence>
        </ul> : !running && <p className="shk-empty">No se encontraron cuentas con ese nombre.</p>}
        {!running && found.length > 0 && <div className="shk-actions">
          {onPublish && <button type="button" className="shk-btn is-primary" onClick={save} disabled={saved === 'saving'}>{saved === 'saving' ? 'Guardando…' : saved === 'ok' ? 'En Files ✓' : 'Guardar en Files (.csv)'}</button>}
          <button type="button" className="shk-btn" onClick={copy}>{saved === 'copied' ? 'Enlaces copiados ✓' : 'Copiar enlaces'}</button>
          {saved === 'error' && <span className="shk-error-inline" role="alert">No se pudo. Inténtalo de nuevo.</span>}
        </div>}
      </div>}
      {!job && available && <p className="shk-intro">Escribe un nombre de usuario y Sherlock comprobará en qué redes existe una cuenta con ese nombre. Tarda alrededor de un minuto.</p>}
      <footer className="shk-foot">
        <span>Úsalo con responsabilidad: para encontrar tus propias cuentas o con fines legítimos. Encontrar un nombre no prueba que sea la misma persona.</span>
        <span>Sherlock Project · MIT · <a href={SOURCE} target="_blank" rel="noopener noreferrer">código fuente ↗</a></span>
      </footer>
    </motion.section>
  </div>, document.body);
}
