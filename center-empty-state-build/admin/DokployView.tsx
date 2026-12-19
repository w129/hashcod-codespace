import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import DokployIcon from './DokployIcon';
import { fetchWithActionProof } from './adminPasskey';

// Dokploy: build and launch the users' platforms, one Dokploy project per DNI account. The server (admin-dokploy-lib.php,
// /api/admin/dokploy behind adminRequire()) talks to the Dokploy instance; its API key never reaches this page.
// Names typed by the administrator and hosts are rendered as plain text. Deleting a platform asks the passkey when dual entry is armed.
// Layout studied from Watermelon UI's deployment/project list blocks (status pill, source line, action row, inline create form)
// and rebuilt on the admin's own tokens.

const when = ts => (ts ? new Date(ts * 1000).toLocaleDateString('es', { dateStyle: 'medium' }) : '');
const PILL = { done: 'online', running: 'paused', error: 'suspended', idle: 'offline', missing: 'suspended', unknown: 'offline' };
const RefreshIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M21 12a9 9 0 11-3-6.7M21 3v6h-6" /></svg>;
const sourceText = s => (s?.type === 'docker' ? `Imagen ${s.image}` : s?.type === 'git' ? `${String(s.url || '').replace(/^https:\/\//, '')} · rama ${s.branch}${s.path && s.path !== '/' ? ` · ${s.path}` : ''}` : '');

async function post(body) {
  const send = () => (body.op === 'delete' ? fetchWithActionProof('/api/admin/dokploy', body, 'dokploy-app-delete', body.applicationId)
    : fetch('/api/admin/dokploy', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  const response = await send();
  if (response.status === 403) { window.location.assign('/'); throw new Error('Sesión de administrador cerrada.'); }
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo completar la acción.');
  return data;
}

function NewPlatform({ account, buildTypes, appsDomain, onDone, onCancel }) {
  const id = useId();
  const [name, setName] = useState(''), [type, setType] = useState('git'), [url, setUrl] = useState(''), [branch, setBranch] = useState('main'), [path, setPath] = useState('/');
  const [build, setBuild] = useState('nixpacks'), [image, setImage] = useState(''), [port, setPort] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const ready = name.trim().length >= 2 && (type === 'git' ? /^https:\/\/\S+$/.test(url.trim()) : image.trim() !== '');
  async function submit(e) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const out = await post({ op: 'create', dni: account.dni, name, port, source: type === 'git' ? { type, url: url.trim(), branch: branch.trim() || 'main', path: path.trim() || '/', buildType: build } : { type, image: image.trim() } });
      await onDone(out.note || (out.host ? `«${name.trim()}» se está desplegando en ${out.host}.` : `«${name.trim()}» se está desplegando.`));
    } catch (err) { setError(err.message); setBusy(false); }
  }
  return <form className="hdok-form" onSubmit={submit} aria-label={`Nueva plataforma para la cuenta ${account.dniLabel}`}>
    <label className="hadm-field"><span>Nombre de la plataforma</span><input value={name} onChange={e => setName(e.target.value)} maxLength={40} autoComplete="off" placeholder="Mi tienda" required autoFocus /></label>
    <fieldset className="hadm-plans hdok-source"><legend>De dónde sale</legend>
      {[['git', 'Repositorio Git', 'https público'], ['docker', 'Imagen de Docker', 'pública']].map(([value, label, hint]) => <label key={value} className="hadm-plan" data-on={type === value}><input type="radio" name={`${id}-source`} checked={type === value} onChange={() => setType(value)} /><b>{label}</b><small>{hint}</small></label>)}
    </fieldset>
    {type === 'git' ? <div className="hdok-grid">
      <label className="hadm-field hdok-wide"><span>Dirección del repositorio</span><input type="url" inputMode="url" value={url} onChange={e => setUrl(e.target.value)} maxLength={300} autoComplete="off" spellCheck="false" placeholder="https://github.com/usuario/proyecto.git" required /></label>
      <label className="hadm-field"><span>Rama</span><input value={branch} onChange={e => setBranch(e.target.value)} maxLength={100} autoComplete="off" spellCheck="false" /></label>
      <label className="hadm-field"><span>Carpeta</span><input value={path} onChange={e => setPath(e.target.value)} maxLength={150} autoComplete="off" spellCheck="false" /></label>
      <label className="hadm-field"><span>Cómo se construye</span><select value={build} onChange={e => setBuild(e.target.value)}>{Object.entries<any>(buildTypes || {}).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label className="hadm-field"><span>Puerto de la aplicación</span><input type="number" min="1" max="65535" value={port} onChange={e => setPort(e.target.value)} placeholder="3000" /></label>
    </div> : <div className="hdok-grid">
      <label className="hadm-field hdok-wide"><span>Imagen</span><input value={image} onChange={e => setImage(e.target.value)} maxLength={200} autoComplete="off" spellCheck="false" placeholder="nginx:1.27" required /></label>
      <label className="hadm-field"><span>Puerto de la aplicación</span><input type="number" min="1" max="65535" value={port} onChange={e => setPort(e.target.value)} placeholder="80" /></label>
    </div>}
    <p className="hadm-note">{appsDomain ? `Recibirá una dirección https en ${appsDomain} con certificado automático.` : 'No hay dominio de plataformas configurado (DOKPLOY_APPS_DOMAIN): se creará sin dirección pública y podrás asignarla en Dokploy.'} El primer despliegue arranca al crearla.</p>
    {error && <p className="hadm-error-text" role="alert">{error}</p>}
    <div className="hadm-row"><button type="submit" className="hadm-btn hsec-primary" disabled={busy || !ready}>{busy ? 'Creando…' : 'Crear y desplegar'}</button><button type="button" className="hadm-btn" disabled={busy} onClick={onCancel}>Cancelar</button></div>
  </form>;
}

function Platform({ app, account, online, onDone }) {
  const [busy, setBusy] = useState(''), [confirm, setConfirm] = useState(false), [error, setError] = useState('');
  const run = async (op, message) => {
    setBusy(op); setError('');
    try { await post({ op, dni: account.dni, applicationId: app.id }); await onDone(message); }
    catch (e) { setError(e.message); }
    setBusy(''); setConfirm(false);
  };
  const gone = app.status === 'missing';
  return <li className="hdok-app" data-testid="dokploy-app" data-status={app.status}>
    <span className="hadm-acct-main">
      <span className="hadm-acct-email">{app.name}<span className="hadm-node-pill" data-state={PILL[app.status] || 'offline'}><i aria-hidden="true" />{app.statusLabel}</span></span>
      <span className="hadm-acct-meta"><span>{sourceText(app.source)}</span>{app.createdAt > 0 && <span>creada el {when(app.createdAt)}</span>}</span>
      {app.host && <a className="hdok-host" href={`https://${app.host}`} target="_blank" rel="noopener noreferrer">{app.host}</a>}
      {error && <span className="hadm-error-text" role="alert">{error}</span>}
      {confirm && <span className="hadm-node-confirm">¿Eliminar «{app.name}»? Se borra de Dokploy con sus despliegues.
        <button type="button" className="hadm-btn hadm-btn--danger" disabled={busy !== ''} onClick={() => run('delete', `«${app.name}» eliminada.`)}>{busy === 'delete' ? 'Eliminando…' : 'Sí, eliminar'}</button>
        <button type="button" className="hadm-btn" disabled={busy !== ''} onClick={() => setConfirm(false)}>Cancelar</button></span>}
    </span>
    {!confirm && <span className="hdok-actions">
      {!gone && <button type="button" className="hadm-btn" disabled={!online || busy !== ''} onClick={() => run(app.status === 'idle' ? 'deploy' : 'redeploy', `Desplegando «${app.name}»…`)}>{busy === 'deploy' || busy === 'redeploy' ? 'Lanzando…' : app.status === 'idle' ? 'Desplegar' : 'Volver a desplegar'}</button>}
      {!gone && (app.status === 'done' || app.status === 'running'
        ? <button type="button" className="hadm-btn" disabled={!online || busy !== ''} onClick={() => run('stop', `«${app.name}» detenida.`)}>{busy === 'stop' ? 'Deteniendo…' : 'Detener'}</button>
        : app.status !== 'idle' && <button type="button" className="hadm-btn" disabled={!online || busy !== ''} onClick={() => run('start', `«${app.name}» iniciada.`)}>{busy === 'start' ? 'Iniciando…' : 'Iniciar'}</button>)}
      <button type="button" className="hadm-btn hdok-remove" disabled={!online || busy !== ''} onClick={() => setConfirm(true)}>Eliminar</button>
    </span>}
  </li>;
}

export default function DokployView() {
  const reduce = useReducedMotion();
  const [state, setState] = useState({ status: 'loading', data: null, error: '' });
  const [query, setQuery] = useState(''), [creating, setCreating] = useState(''), [message, setMessage] = useState('');

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/admin/dokploy', { credentials: 'same-origin', cache: 'no-store' });
      if (response.status === 403) { window.location.assign('/'); return; }
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo leer el estado de Dokploy.');
      setState({ status: 'ok', data, error: '' });
    } catch (e) { setState(s => ({ ...s, status: s.data ? 'ok' : 'error', error: e.message })); }
  }, []);
  useEffect(() => { load(); }, [load]);
  // while something is deploying, look again on its own
  const deploying = state.data?.accounts.some(a => a.apps.some(p => p.status === 'running'));
  useEffect(() => { if (!deploying) return undefined; const id = setInterval(load, 6000); return () => clearInterval(id); }, [deploying, load]);

  const data = state.data;
  const usable = !!data && data.configured && data.online;
  const accounts = useMemo(() => {
    const q = query.replace(/\D/g, '');
    return (data?.accounts || []).filter(a => !q || a.dni.includes(q));
  }, [data, query]);
  const total = (data?.accounts || []).reduce((n, a) => n + a.apps.length, 0);
  const done = async text => { setMessage(text); setCreating(''); await load(); };

  return <div className="hadm-grid">
    <section className="hadm-card hadm-docs hadm-nodes hdok" aria-labelledby="hdok-title">
      <header className="hadm-card-head hadm-docs-head">
        <div className="hadm-docs-titles">
          <span className="hadm-review-mark hdok-mark" aria-hidden="true"><DokployIcon size={24} /></span>
          <div><h2 id="hdok-title">Dokploy</h2>
            <p className="hadm-note">Desarrolla y lanza las plataformas de los usuarios: un proyecto de Dokploy por cada cuenta DNI.</p></div>
        </div>
        <div className="hadm-accounts-tools">
          {data && <span className="hadm-node-pill hdok-conn" data-state={!data.configured ? 'offline' : data.online ? 'online' : 'suspended'}><i aria-hidden="true" />{!data.configured ? 'Sin configurar' : data.online ? `Conectado${data.version ? ` · ${data.version}` : ''}` : 'Sin conexión'}</span>}
          <button type="button" className="hadm-icon-btn" aria-label="Actualizar" title="Actualizar" onClick={load}><RefreshIcon /></button>
        </div>
      </header>

      {state.status === 'loading' && <ul className="hadm-docs-list" aria-hidden="true">{[0, 1, 2].map(i => <li key={i} className="hadm-doc hadm-doc--skeleton"><span /><span /></li>)}</ul>}
      {state.status === 'error' && <p className="hadm-error-text" role="alert">{state.error} <button type="button" className="hadm-link" onClick={load}>Reintentar</button></p>}

      {data && !data.configured && <div className="hdok-setup" data-testid="dokploy-setup">
        <p className="hadm-docs-empty-title">Conecta tu servidor de Dokploy</p>
        <p className="hadm-note">Dokploy se instala en un servidor propio con Docker (no dentro de esta aplicación). Cuando lo tengas:</p>
        <ol>
          <li>En Dokploy, abre <b>Settings › API Keys</b> y crea una clave.</li>
          <li>En Railway, en las variables del servicio, añade <code>DOKPLOY_URL</code> (la dirección https de tu Dokploy) y <code>DOKPLOY_API_KEY</code> (esa clave). No la envíes por chat.</li>
          <li>Opcional: <code>DOKPLOY_APPS_DOMAIN</code>, un dominio cuyo comodín (*.dominio) apunte a ese servidor, para dar a cada plataforma su dirección https.</li>
        </ol>
        <p className="hadm-note">Falta: {data.missing.join(' y ')}.</p>
      </div>}
      {data && data.configured && !data.online && <p className="hadm-warning hdok-warn" role="alert">Dokploy no responde o rechazó la clave. Revisa DOKPLOY_URL y DOKPLOY_API_KEY, y que el servidor esté encendido. Las plataformas ya registradas se muestran abajo, sin estado.</p>}
      {data?.accountsError && <p className="hadm-error-text" role="alert">{data.accountsError}</p>}
      {message && <p className="hadm-note hadm-nodes-message" role="status">{message}</p>}

      {data && <>
        <div className="hdok-bar">
          <label className="hadm-search hdok-search"><span className="hadm-sr">Buscar por DNI</span><input type="search" inputMode="numeric" value={query} onChange={e => setQuery(e.target.value)} placeholder="Buscar por DNI" autoComplete="off" /></label>
          <p className="hadm-note">{data.accounts.length} {data.accounts.length === 1 ? 'cuenta DNI' : 'cuentas DNI'} · {total} {total === 1 ? 'plataforma' : 'plataformas'}</p>
        </div>
        {accounts.length === 0 && <div className="hadm-docs-empty">
          <p className="hadm-docs-empty-title">{data.accounts.length === 0 ? 'Todavía no hay cuentas DNI' : 'Ninguna cuenta con ese DNI'}</p>
          <p className="hadm-note">{data.accounts.length === 0 ? 'Cuando alguien cree su cuenta con xu.dni aparecerá aquí, lista para lanzarle una plataforma.' : 'Revisa los números o borra la búsqueda.'}</p>
        </div>}
        <ul className="hadm-docs-list hdok-accounts" aria-label="Cuentas DNI">
          {accounts.map((a, i) => <motion.li key={a.dni} className="hdok-account" data-testid="dokploy-account" initial={reduce || i > 12 ? false : { opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: reduce ? 0 : Math.min(i, 12) * .02 }}>
            <div className="hdok-account-head">
              <span className="hadm-acct-avatar" aria-hidden="true">D</span>
              <span className="hadm-acct-main">
                <span className="hadm-acct-email">DNI {a.dniLabel}{a.pro && <span className="hadm-tag hadm-tag--pro">Premium+</span>}{a.banned && <span className="hadm-tag hadm-tag--over">Suspendida</span>}</span>
                <span className="hadm-acct-meta">{a.createdAt > 0 && <span>cuenta del {when(a.createdAt)}</span>}<span>{a.project ? (a.project.missing ? 'su proyecto ya no está en Dokploy: se creará de nuevo' : `proyecto ${a.project.name}`) : 'sin proyecto todavía'}</span><span>{a.apps.length} de {data.maxApps} plataformas</span></span>
              </span>
              {creating !== a.dni && <button type="button" className="hadm-btn hdok-new" disabled={!usable || a.apps.length >= data.maxApps} title={!usable ? 'Dokploy no está conectado' : undefined} onClick={() => { setCreating(a.dni); setMessage(''); }}>Nueva plataforma</button>}
            </div>
            {creating === a.dni && <NewPlatform account={a} buildTypes={data.buildTypes} appsDomain={data.appsDomain} onDone={done} onCancel={() => setCreating('')} />}
            {a.apps.length > 0 && <ul className="hdok-apps" aria-label={`Plataformas de la cuenta ${a.dniLabel}`}>{a.apps.map(app => <Platform key={app.id} app={app} account={a} online={usable} onDone={done} />)}</ul>}
          </motion.li>)}
        </ul>
      </>}
    </section>
  </div>;
}
