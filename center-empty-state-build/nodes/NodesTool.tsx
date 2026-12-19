import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import ServerIcon from './ServerIcon';
import '../tokenization.css';
import './nodes.css';

// Mis servidores (Toolbook 5-3). The signed-in account links its own machines with the local agent and manages them.
// Phase 1: registration and presence. Each server's https address (s<number>.hashcodcodespace.dev) comes in phase 2.
const API = '/api/nodes';
const PLATFORM = typeof window !== 'undefined' ? window.location.origin : 'https://hashcodcodespace.dev';

async function api(method: string, body?: any) {
  const response = await fetch(API, {
    method, credentials: 'same-origin', cache: 'no-store',
    headers: body ? { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}

const ago = ts => {
  if (!ts) return 'nunca';
  const s = Math.max(0, Math.round(Date.now() / 1000 - ts));
  if (s < 60) return 'hace unos segundos';
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  if (s < 86400) return `hace ${Math.round(s / 3600)} h`;
  return new Date(ts * 1000).toLocaleDateString('es', { dateStyle: 'medium' });
};
function stateOf(server) {
  if (server.status === 'suspended') return ['suspended', 'Suspendido por el administrador'];
  if (server.status === 'paused') return ['paused', 'Pausado'];
  return server.online ? ['online', 'En línea'] : ['offline', 'Desconectado'];
}

export const gbText = b => { const g = b / 1e9; return g >= 10 ? `${Math.round(g)} GB` : g >= 0.01 ? `${g.toFixed(2).replace(/\.?0+$/, '')} GB` : `${Math.round(b / 1e6)} MB`; };
const dayText = ts => new Date(ts * 1000).toLocaleDateString('es', { day: 'numeric', month: 'long' });
const CLOUDFLARED = 'https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/';
/** Where publishing stands: [tone, text, help link?]. */
function publishState(server) {
  if (!server.publishing) return ['muted', 'La publicación https aún no está activa en la plataforma.'];
  if (server.status === 'suspended') return ['bad', 'No publicado: servidor suspendido.'];
  if (server.status === 'paused') return ['muted', 'No publicado: servidor pausado.'];
  if (server.plan?.overPlan) return ['bad', `Fuera de tu plan: el plan ${server.plan.pro ? 'Premium+' : 'Gratis'} incluye ${server.plan.servers} servidor${server.plan.servers === 1 ? '' : 'es'}. Pásate a Premium+ o elimina otro para volver a publicarlo.`];
  if (server.usage?.over) return ['bad', `Llegaste al límite de tráfico de este mes (${gbText(server.usage.limit)}). Vuelve a publicarse el ${dayText(server.usage.resetsAt)}.`];
  if (!server.port) return ['warn', 'Elige el puerto de tu app para publicarla.'];
  if (!server.tunnelReady) return ['muted', 'Preparando la dirección…'];
  if (!server.online) return ['warn', 'Tu equipo está desconectado: enciende el agente.'];
  if (server.tunnel === 'missing') return ['warn', 'Falta cloudflared en tu equipo.', CLOUDFLARED];
  if (server.appUp === false) return ['warn', `Tu app no responde en el puerto ${server.port}.`];
  if (server.tunnel === 'running') return server.visibility === 'public' && server.plan?.effectiveVisibility === 'private'
    ? ['warn', 'Publicado en privado: el acceso público es de Premium+. Solo tú puedes abrirlo.']
    : ['good', 'Publicado.'];
  return ['muted', 'Conectando el túnel…'];
}

function CopyButton({ text, label }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); } catch {
      const area = Object.assign(document.createElement('textarea'), { value: text }); document.body.appendChild(area); area.select(); document.execCommand('copy'); area.remove();
    }
    setDone(true); setTimeout(() => setDone(false), 1600);
  };
  return <button type="button" className="htk-button hnd-copy" onClick={copy} aria-label={done ? 'Copiado' : label}>{done ? 'Copiado' : 'Copiar'}</button>;
}

/**
 * A linked machine that stopped answering: how to start the agent again, repair it (the installer without a code
 * updates the agent and its autostart on an already-linked machine), read its log, or link it again.
 */
const OFFLINE_STEPS = {
  windows: {
    start: `Start-Process powershell -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File',"$env:LOCALAPPDATA\\Hashcod\\servidor\\iniciar.ps1"`,
    repair: `irm "${PLATFORM}/servidor/instalar.ps1" | iex`,
    log: `Get-Content "$env:LOCALAPPDATA\\Hashcod\\servidor\\agente.log" -Tail 20 -Encoding UTF8`,
    shell: 'PowerShell',
  },
  unix: {
    start: 'nohup ~/.hashcod/servidor/iniciar.sh >/dev/null 2>&1 &',
    repair: `curl -fsSL "${PLATFORM}/servidor/instalar.sh" | sh`,
    log: 'tail -n 20 ~/.hashcod/servidor/agente.log',
    shell: 'Terminal',
  },
};
function OfflineHelp({ server }) {
  const [os, setOs] = useState(() => (/windows/i.test(server.os || '') ? 'windows' : /linux|darwin|mac/i.test(server.os || '') ? 'unix' : (/Windows/i.test(navigator.userAgent) ? 'windows' : 'unix')));
  const steps = OFFLINE_STEPS[os];
  // Opened when the machine has been silent a while (a quick reboot stays folded).
  const long = !server.lastSeen || Date.now() / 1000 - server.lastSeen > 600;
  return <details className="hnd-offline" open={long || undefined}>
    <summary><span className="hnd-offline-mark" aria-hidden="true">!</span><span><b>Tu equipo no responde</b><small>Arranca o repara el agente de Hashcod en ese equipo.</small></span></summary>
    <div className="hnd-offline-body">
      <div className="hnd-os" role="tablist" aria-label={`Sistema del servidor #${server.number}`}>
        {[['windows', 'Windows'], ['unix', 'Mac / Linux']].map(([id, label]) =>
          <button key={id} type="button" role="tab" aria-selected={os === id} className="hnd-os-tab" onClick={() => setOs(id)}>{label}</button>)}
      </div>
      <ol className="hnd-offline-steps">
        <li><b>Enciende el equipo y entra a tu sesión.</b> El agente arranca solo; en unos segundos este servidor vuelve a «En línea».</li>
        <li><b>¿Sigue desconectado? Arráncalo ahora</b> pegando esto en la {steps.shell} de ese equipo:
          <div className="hnd-command"><code tabIndex={0}>{steps.start}</code><CopyButton text={steps.start} label="Copiar comando para arrancar" /></div></li>
        <li><b>¿Tampoco? Repáralo.</b> Vuelve a instalar el agente y su arranque automático; no hace falta código ni se crea otro servidor.
          {os === 'windows' && <a className="htk-button htk-button--primary hnd-download" href="/servidor/instalar.cmd?repair=1" download="Reparar-servidor-Hashcod.cmd">Descargar reparador</a>}
          <div className="hnd-command"><code tabIndex={0}>{steps.repair}</code><CopyButton text={steps.repair} label="Copiar comando para reparar" /></div></li>
        <li><b>Mira qué pasó</b> en el registro del agente:
          <div className="hnd-command"><code tabIndex={0}>{steps.log}</code><CopyButton text={steps.log} label="Copiar comando del registro" /></div></li>
      </ol>
      <p className="htk-muted">Si el reparador dice que <b>falta el código</b>, ese equipo perdió su vínculo: elimina este servidor y pulsa «Conectar un equipo». Si cambiaste de equipo, haz lo mismo desde el nuevo.</p>
    </div>
  </details>;
}

function ServerCard({ server, onAction, onOpen, busy, canPublic }) {
  const [state, label] = stateOf(server);
  const [port, setPort] = useState(String(server.port || ''));
  const [confirming, setConfirming] = useState(false);
  useEffect(() => { setPort(String(server.port || '')); }, [server.port]);
  const portValue = port.trim() === '' ? 0 : Number(port);
  const portValid = Number.isInteger(portValue) && portValue >= 0 && portValue <= 65535;
  const dirty = portValid && (portValue !== server.port);
  return <li className="hnd-card" data-state={state}>
    <div className="hnd-card-head">
      <span className="hnd-card-mark" aria-hidden="true"><ServerIcon /></span>
      <div className="hnd-card-title"><b>{server.name}</b><small>Servidor #{server.number} · {server.os || 'Sistema desconocido'}{server.agent ? ` · agente ${server.agent}` : ''}</small></div>
      <span className="hnd-pill" data-state={state}><i aria-hidden="true" />{label}</span>
    </div>
    {state === 'suspended' && <p className="hnd-alert" role="status">El administrador suspendió este servidor{server.suspendedReason ? `: ${server.suspendedReason}` : '.'} Escríbele si crees que es un error.</p>}
    <dl className="hnd-facts">
      <div><dt>Última señal</dt><dd>{ago(server.lastSeen)}</dd></div>
      <div><dt>Dirección https</dt><dd>{server.address ? <span className="hnd-address">{server.address.replace(/^https:\/\//, '')}</span> : <span className="hnd-soon">Pronto: s{server.number}.hashcodcodespace.dev</span>}</dd></div>
    </dl>
    {server.usage && <div className="hnd-usage" data-over={server.usage.over ? 'true' : 'false'}>
      <div className="hnd-usage-row"><span>Tráfico este mes</span><b>{gbText(server.usage.bytes)} de {gbText(server.usage.limit)}</b></div>
      <div className="hnd-usage-bar" role="progressbar" aria-label="Tráfico usado este mes" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round(server.usage.bytes * 100 / Math.max(1, server.usage.limit)))}>
        <i style={{ width: `${Math.min(100, server.usage.bytes * 100 / Math.max(1, server.usage.limit))}%` }} /></div>
    </div>}
    {state === 'offline' && <OfflineHelp server={server} />}
    {(() => { const [tone, text, help] = publishState(server); return <p className="hnd-publish" data-tone={tone} role="status"><i aria-hidden="true" /><span>{text}{help && <> <a href={help} target="_blank" rel="noreferrer">Cómo instalarlo ↗</a></>}</span></p>; })()}
    <div className="hnd-settings">
      <label className="hnd-field"><span>Puerto local a publicar</span>
        <input inputMode="numeric" placeholder="p. ej. 3000" value={port} maxLength={5} disabled={busy || state === 'suspended'} aria-invalid={!portValid}
          onChange={e => setPort(e.target.value.replace(/[^0-9]/g, ''))} /></label>
      <label className="hnd-field"><span>Visibilidad</span>
        <select value={server.visibility} disabled={busy || state === 'suspended'} onChange={e => onAction(server, 'settings', { port: server.port, visibility: e.target.value })}>
          <option value="private">Privado (solo tú)</option><option value="public" disabled={!canPublic && server.visibility !== 'public'}>Público (cualquiera con el enlace){canPublic ? '' : ' · Premium+'}</option></select></label>
      {dirty && <button type="button" className="htk-button htk-button--primary" disabled={busy} onClick={() => onAction(server, 'settings', { port: portValue, visibility: server.visibility })}>Guardar puerto</button>}
      {!portValid && <em role="alert">Escribe un puerto entre 1 y 65535.</em>}
    </div>
    <div className="hnd-card-actions">
      {server.address && server.status === 'active' && !server.plan?.overPlan && <button type="button" className="htk-button htk-button--primary" disabled={busy} onClick={() => onOpen(server)}>Abrir ↗</button>}
      {server.address && (server.plan?.effectiveVisibility ?? server.visibility) === 'public' && <CopyButton text={server.address} label="Copiar enlace" />}
      {state !== 'suspended' && (server.status === 'paused'
        ? <button type="button" className="htk-button" disabled={busy} onClick={() => onAction(server, 'resume')}>Reanudar</button>
        : <button type="button" className="htk-button" disabled={busy} onClick={() => onAction(server, 'pause')}>Pausar</button>)}
      {confirming
        ? <span className="hnd-confirm">¿Eliminar #{server.number}? <button type="button" className="htk-button hnd-danger" disabled={busy} onClick={() => onAction(server, 'delete')}>Sí, eliminar</button><button type="button" className="htk-button" onClick={() => setConfirming(false)}>No</button></span>
        : <button type="button" className="htk-button" disabled={busy} onClick={() => setConfirming(true)}>Eliminar</button>}
    </div>
  </li>;
}

/** The account's plan: what it includes and, on Gratis, the way to Pro. */
function PlanStrip({ plan, plans, used, onUpgrade }) {
  const unit = n => `${n} servidor${n === 1 ? '' : 'es'}`;
  const facts = p => [unit(p.servers), p.public ? 'públicos o privados' : 'solo privados', `${p.gb} GB/mes cada uno`];
  return <section className="hnd-plan" data-pro={plan.pro ? 'true' : 'false'} aria-label="Tu plan">
    <div className="hnd-plan-main">
      <span className="hnd-plan-badge">{plan.pro ? 'Premium+' : 'Gratis'}</span>
      <div><b>Plan {plan.pro ? 'Premium+' : 'Gratis'}</b><small>{facts(plan).join(' · ')} · {used > plan.servers ? `${used} conectados, ${used - plan.servers} fuera del plan` : `usas ${used} de ${plan.servers}`}</small></div>
    </div>
    {!plan.pro && plans?.pro && <div className="hnd-plan-up">
      <small>Con Premium+: {facts(plans.pro).join(' · ')}</small>
      <button type="button" className="htk-button htk-button--primary" onClick={onUpgrade}>Pasar a Premium+</button>
    </div>}
  </section>;
}

export default function NodesTool({ onClose }) {
  const reduce = useReducedMotion();
  const [data, setData] = useState({ status: 'loading', servers: [], max: 5, plan: null, plans: null, error: '' });
  const [upsell, setUpsell] = useState(false);
  const [pairing, setPairing] = useState(null);     // { code, expiresAt, known: Set }
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const dialog = useRef(null), alive = useRef(true);

  const load = useCallback(async () => {
    const { status, data: d } = await api('GET').catch(() => ({ status: 0, data: {} }));
    if (!alive.current) return null;
    if (status === 401) { setData({ status: 'signin', servers: [], max: 5, plan: null, plans: null, error: d.error || '' }); return null; }
    if (!d.ok) { setData(s => ({ ...s, status: s.servers.length ? 'ok' : 'error', error: d.error || 'No se pudieron leer tus servidores.' })); return null; }
    setData({ status: 'ok', servers: d.servers, max: d.max, plan: d.plan || null, plans: d.plans || null, error: '' });
    return d.servers;
  }, []);

  useLayoutEffect(() => {
    const previousFocus = document.activeElement as HTMLElement;
    const targets = Array.from(document.querySelectorAll<HTMLElement>('body > main, body > footer'));
    const states = targets.map(n => n.inert), overflow = document.body.style.overflow;
    targets.forEach(n => { n.inert = true; }); document.body.style.overflow = 'hidden';
    return () => { targets.forEach((n, i) => { n.inert = states[i]; }); document.body.style.overflow = overflow; previousFocus?.focus?.(); };
  }, []);
  useEffect(() => { load(); const id = setInterval(load, 15000); return () => { alive.current = false; clearInterval(id); }; }, [load]);
  useEffect(() => { dialog.current?.querySelector('[data-autofocus]')?.focus(); }, [data.status, pairing?.code]);

  // While a code is shown, look for the new server every 3 s; the code expires after 10 minutes.
  useEffect(() => {
    if (!pairing) return undefined;
    const id = setInterval(async () => {
      if (Date.now() / 1000 > pairing.expiresAt) { setPairing(null); setError('El código caducó. Genera otro.'); return; }
      const servers = await load();
      const fresh = servers?.find(s => !pairing.known.has(s.id));
      if (fresh) { setPairing(null); setNotice(`¡Listo! «${fresh.name}» quedó conectado como servidor #${fresh.number}.`); }
    }, 3000);
    return () => clearInterval(id);
  }, [pairing, load]);

  const startPairing = async () => {
    setBusy(true); setError(''); setNotice(''); setUpsell(false);
    const { data: d } = await api('POST', { action: 'pair-start' }).catch(() => ({ data: {} }));
    if (!alive.current) return;
    setBusy(false);
    if (!d.ok) { setError(d.error || 'No se pudo generar el código.'); setUpsell(d.code === 'plan_limit'); return; }
    setPairing({ code: d.code, expiresAt: d.expiresAt, known: new Set(data.servers.map(s => s.id)) });
  };
  const open = async (server) => {
    const tab = window.open('about:blank', '_blank');   // opened in the click so popup blockers allow it
    setError(''); setUpsell(false);
    const { data: d } = await api('POST', { action: 'open', id: server.id }).catch(() => ({ data: {} }));
    if (!d.ok) { tab?.close(); setError(d.error || 'No se pudo abrir el servidor.'); setUpsell(d.code === 'plan_limit'); return; }
    if (tab) { tab.opener = null; tab.location.replace(d.url); } else window.location.assign(d.url);
  };
  const act = async (server, action, extra = {}) => {
    setBusy(true); setError(''); setNotice(''); setUpsell(false);
    const { data: d } = await api('POST', { action, id: server.id, ...extra }).catch(() => ({ data: {} }));
    if (!alive.current) return;
    setBusy(false);
    if (!d.ok) { setError(d.error || 'No se pudo completar la acción.'); setUpsell(d.code === 'plan_limit' || d.code === 'plan_public'); return; }
    setNotice(action === 'delete' ? `Servidor #${server.number} eliminado. Su agente se desconectará solo.` : action === 'pause' ? `Servidor #${server.number} pausado.` : action === 'resume' ? `Servidor #${server.number} reanudado.` : 'Cambios guardados.');
    load();
  };

  const [osTab, setOsTab] = useState(() => (/Windows/i.test(navigator.userAgent) ? 'windows' : /Mac|Linux|X11/i.test(navigator.userAgent) ? 'unix' : 'windows'));
  const winLine = pairing ? `irm "${PLATFORM}/servidor/instalar.ps1?code=${pairing.code}" | iex` : '';
  const unixLine = pairing ? `curl -fsSL "${PLATFORM}/servidor/instalar.sh?code=${pairing.code}" | sh` : '';
  const command = pairing ? `node agent.js --connect ${pairing.code} --server-only${PLATFORM !== 'https://hashcodcodespace.dev' ? ` --origin ${PLATFORM}` : ''}` : '';
  const left = pairing ? Math.max(0, Math.round(pairing.expiresAt - Date.now() / 1000)) : 0;
  const canAdd = data.status === 'ok' && data.servers.length < data.max;
  const isPro = !!data.plan?.pro;
  // Checkout lives in the platform's Pro dialog: close this one and ask for it.
  const upgrade = () => { onClose(); setTimeout(() => window.dispatchEvent(new CustomEvent('hashcod:pro-required', { detail: { source: 'servers' } })), 0); };

  return createPortal(<div className="htk-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <motion.section ref={dialog} id="d5NodesTool" className="htk-shell htk-shell--wide hnd" role="dialog" aria-modal="true" aria-labelledby="hnd-title"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: .985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: reduce ? 0 : .2 }}
      onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); onClose(); }
        if (event.key !== 'Tab') return;
        const nodes = Array.from(dialog.current.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled])') as NodeListOf<HTMLElement>);
        if (!nodes.length) return;
        if (event.shiftKey && document.activeElement === nodes[0]) { event.preventDefault(); nodes.at(-1).focus(); }
        else if (!event.shiftKey && document.activeElement === nodes.at(-1)) { event.preventDefault(); nodes[0].focus(); }
      }}>
      <header className="htk-header">
        <div className="htk-title-group"><span className="htk-mark"><ServerIcon /></span>
          <div><span className="htk-eyebrow">Hashcod · Servidores</span><h2 id="hnd-title">Mis servidores</h2></div></div>
        <button className="htk-icon-button" type="button" aria-label="Cerrar servidores" onClick={onClose}>×</button>
      </header>
      {error && <p className="htk-error hnd-error" role="alert"><span>{error}</span>{upsell && !isPro && <button type="button" className="htk-button htk-button--primary" onClick={upgrade}>Pasar a Premium+</button>}</p>}
      {notice && <p className="htk-notice" role="status">{notice}</p>}
      <div className="hnd-body">
        {data.status === 'ok' && data.plan && <PlanStrip plan={data.plan} plans={data.plans} used={data.servers.length} onUpgrade={upgrade} />}
        {data.status === 'loading' && <ul className="hnd-list hnd-list--skeleton" aria-hidden="true"><li /><li /></ul>}
        {data.status === 'signin' && <div className="hnd-empty"><b>Inicia sesión con tu cuenta</b><p className="htk-muted">Tus servidores se vinculan a tu cuenta de Hashcod.</p></div>}
        {data.status === 'error' && <div className="hnd-empty"><b>No se pudieron leer tus servidores</b><p className="htk-muted">{data.error}</p><button type="button" className="htk-button" onClick={load}>Reintentar</button></div>}

        {pairing && <section className="hnd-pair" aria-labelledby="hnd-pair-title">
          <h3 id="hnd-pair-title">Conecta tu equipo</h3>
          <div className="hnd-os" role="tablist" aria-label="Sistema del equipo">
            {[['windows', 'Windows'], ['unix', 'Mac / Linux'], ['manual', 'Manual']].map(([id, label]) =>
              <button key={id} type="button" role="tab" aria-selected={osTab === id} className="hnd-os-tab" onClick={() => setOsTab(id)}>{label}</button>)}
          </div>
          {osTab === 'windows' && <div className="hnd-install" role="tabpanel" aria-label="Windows">
            <ol>
              <li>Descarga el instalador y ábrelo con doble clic. Si Windows avisa, pulsa <b>Más información → Ejecutar de todas formas</b>.</li>
              <li>Escribe <b>s</b> cuando te pregunte si conectas este equipo. Instala lo que falte (Node.js portátil y cloudflared), sin permisos de administrador, y deja el servidor arrancando solo con Windows.</li>
            </ol>
            <a data-autofocus className="htk-button htk-button--primary hnd-download" href={`/servidor/instalar.cmd?code=${encodeURIComponent(pairing.code)}`} download="Instalar-servidor-Hashcod.cmd">Descargar instalador</a>
            <p className="htk-muted">O pega esto en <b>PowerShell</b>:</p>
            <div className="hnd-command"><code tabIndex={0}>{winLine}</code><CopyButton text={winLine} label="Copiar comando de PowerShell" /></div>
          </div>}
          {osTab === 'unix' && <div className="hnd-install" role="tabpanel" aria-label="Mac / Linux">
            <p className="hnd-lead">Abre la <b>Terminal</b> y pega esto:</p>
            <div className="hnd-command"><code data-autofocus tabIndex={0}>{unixLine}</code><CopyButton text={unixLine} label="Copiar comando de la terminal" /></div>
            <p className="htk-muted">Escribe <b>s</b> cuando te pregunte. Instala lo que falte y deja el servidor arrancando solo al iniciar sesión.</p>
          </div>}
          {osTab === 'manual' && <div className="hnd-install" role="tabpanel" aria-label="Manual">
            <p className="hnd-lead">En la carpeta <b>local-agent</b> del repositorio de Hashcod (Node.js 18 o superior), ejecuta:</p>
            <div className="hnd-command"><code data-autofocus tabIndex={0}>{command}</code><CopyButton text={command} label="Copiar comando" /></div>
          </div>}
          <div className="hnd-code-row"><span>Código</span><b className="hnd-code">{pairing.code}</b><CopyButton text={pairing.code} label="Copiar código" /></div>
          <p className="hnd-wait" role="status"><span className="hnd-spinner" aria-hidden="true" />Esperando a tu equipo… el código caduca en {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}.</p>
          <p className="htk-muted">El agente te pregunta en tu equipo antes de conectarse. La plataforma verá su nombre, sistema y si está en línea; no puede ejecutar nada en él.</p>
          <button type="button" className="htk-button" onClick={() => setPairing(null)}>Cancelar</button>
        </section>}

        {data.status === 'ok' && !pairing && data.servers.length === 0 && <div className="hnd-empty">
          <span className="hnd-empty-mark" aria-hidden="true"><ServerIcon /></span>
          <b>Aún no tienes servidores</b>
          <p className="htk-muted">Conecta tu propio equipo a Hashcod y publica tus apps con su propia dirección https (s123.hashcodcodespace.dev).</p>
        </div>}

        {data.servers.length > 0 && <ul className="hnd-list" aria-label="Tus servidores">{data.servers.map(server => <ServerCard key={server.id} server={server} onAction={act} onOpen={open} busy={busy} canPublic={data.plan ? !!data.plan.public : true} />)}</ul>}
      </div>
      <footer className="htk-footer">
        <span className="htk-muted">{data.status === 'ok' ? (data.servers.length > data.max ? `${data.servers.length} servidores · tu plan incluye ${data.max}` : `${data.servers.length} de ${data.max} servidores`) : ''}</span>
        {!pairing && data.status === 'ok' && <button type="button" data-autofocus className="htk-button htk-button--primary" disabled={busy || !canAdd} title={canAdd ? '' : 'Llegaste al máximo de servidores de tu plan'} onClick={startPairing}>{busy ? 'Generando…' : 'Conectar un equipo'}</button>}
      </footer>
    </motion.section>
  </div>, document.body);
}
