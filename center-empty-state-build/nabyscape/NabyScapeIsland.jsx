import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bot, CalendarDays, ChevronDown, ChevronUp, GripHorizontal, Music2, NotebookPen, Settings2, Timer, X } from 'lucide-react';
import { readHashcodCommandOwner } from '../hashcod-command';
import { readPolicyConsent } from '../policy-consent';
import { formatTime, initialState, islandPath, loadState, remaining } from './core';
import MediaPanel from './MediaPanel';
import { FocusPanel, NotesPanel, UtilitiesPanel } from './ProductivityPanels';
import './nabyscape.css';

const tabs = [['music', 'Música', Music2], ['focus', 'Enfoque', Timer], ['notes', 'Notas', NotebookPen], ['tools', 'Utilidades', CalendarDays], ['settings', 'Ajustes', Settings2]];
const ready = () => readPolicyConsent() && !document.body.classList.contains('hpa-locked') && !document.body.classList.contains('hpc-locked') && !document.getElementById('hashcodPlatformIntro');
function NabyMark() {
  // Official platform favicon geometry, without its background tile.
  return <svg className="hni-mark" viewBox="0 0 512 512" width="28" height="28" fill="none" aria-hidden="true" focusable="false">
    <path d="M128 344H80C60.118 344 44 327.882 44 308V104C44 84.118 60.118 68 80 68H432C451.882 68 468 84.118 468 104V308C468 327.882 451.882 344 432 344H384" stroke="currentColor" strokeWidth="34" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M247.5 278.5C251.2 272.1 260.8 272.1 264.5 278.5L380.5 448.2C384.5 454.9 379.7 460 372 460H140C132.3 460 127.5 454.9 131.5 448.2L247.5 278.5Z" fill="currentColor" />
  </svg>;
}

export default function NabyScapeIsland() {
  const [owner, setOwner] = useState(null);
  useEffect(() => {
    let alive = true, controller, sequence = 0, wasReady = false;
    async function verify() {
      const next = ++sequence; controller?.abort();
      if (!ready()) { setOwner(null); return; }
      controller = new AbortController();
      try { const id = await readHashcodCommandOwner({ signal: controller.signal }); if (alive && next === sequence && ready()) setOwner(id); }
      catch { if (alive && next === sequence) setOwner(null); }
    }
    function gate() { const available = Boolean(ready()); if (!available) { sequence++; controller?.abort(); setOwner(null); } else if (!wasReady) void verify(); wasReady = available; }
    const observer = new MutationObserver(gate); observer.observe(document.body, { attributes: true, attributeFilter: ['class','data-hashcod-policy-consent'] });
    const focus = () => { void verify(); };
    window.addEventListener('focus', focus); window.addEventListener('hashcod:policy-consent', gate); window.addEventListener('hashcod:platform-intro-done', gate);
    // every 30 s only while the tab is visible (focus on return refreshes): a hidden tab must not keep the server awake (Railway Serverless)
    const timer = setInterval(() => { if (!document.hidden) focus(); }, 30000); gate();
    return () => { alive = false; sequence++; controller?.abort(); clearInterval(timer); observer.disconnect(); window.removeEventListener('focus', focus); window.removeEventListener('hashcod:policy-consent', gate); window.removeEventListener('hashcod:platform-intro-done', gate); };
  }, []);
  return owner ? createPortal(<Island key={owner} owner={owner} />, document.body) : null;
}

function Island({ owner }) {
  const [loaded] = useState(() => loadState(owner));
  const [state, update] = useState(loaded.state), [storageNotice, setStorageNotice] = useState(loaded.error), blocked = useRef(Boolean(loaded.error));
  const [mode, setMode] = useState('compact'), [tab, setTab] = useState('music'), [notice, report] = useState('');
  const [media, setMedia] = useState({ playing: false, title: '', lyric: '' }), [now, setNow] = useState(Date.now), [size, setSize] = useState(() => ({ width: innerWidth, height: innerHeight }));
  const [resetConfirm, setResetConfirm] = useState(false), drag = useRef(null), toggle = useRef(null);
  const expanded = mode === 'open', tucked = mode === 'tucked';
  const width = Math.min(tucked ? 52 : expanded ? 420 : 308, Math.max(0, size.width - 24));
  const x = Math.max(width / 2 + 12, Math.min(size.width - width / 2 - 12, state.x * size.width));
  const y = Math.max(8, Math.min(size.height - 70, state.y));
  const focus = state.focus.deadline !== null ? state.focus : state.timer.deadline !== null ? state.timer : null;
  const summary = focus ? `${focus.phase} · ${formatTime(remaining(focus, now))}` : media.playing ? media.lyric || media.title : new Date(now).toLocaleTimeString('es-DO', { hour: '2-digit', minute: '2-digit' });
  useEffect(() => {
    if (blocked.current) return;
    try { localStorage.setItem(loaded.key, JSON.stringify(state)); setStorageNotice(''); }
    catch { setStorageNotice('No se pudo guardar en este navegador. Tus cambios siguen en esta ventana; descarga las notas antes de salir.'); }
  }, [state]);
  useEffect(() => {
    let timer;
    const tick = () => setNow(Date.now());
    const visible = () => { clearInterval(timer); if (!document.hidden) { tick(); timer = setInterval(tick, 1000); } };
    visible(); document.addEventListener('visibilitychange', visible);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', visible); };
  }, []);
  useEffect(() => {
    const finished = ['focus', 'timer'].filter(key => state[key].deadline !== null && state[key].deadline <= now);
    if (!finished.length) return;
    report(finished.map(key => `${state[key].phase || 'Temporizador'} terminado`).join(' · '));
    update(current => { const next = { ...current }; for (const key of finished) if (current[key].deadline !== null && current[key].deadline <= now) next[key] = { ...current[key], deadline: null, remaining: 0 }; return next; });
  }, [now, state.focus.deadline, state.timer.deadline]);
  useEffect(() => {
    const resize = () => setSize({ width: innerWidth, height: innerHeight }); window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  function move(clientX, clientY) {
    const left = Math.max(width / 2 + 12, Math.min(size.width - width / 2 - 12, clientX)), top = Math.max(8, Math.min(size.height - 70, clientY));
    update(current => ({ ...current, x: left / size.width, y: top }));
  }
  function connectAI() {
    const details = document.querySelector('details.hwm-status[data-webmcp-control]');
    if (details) { details.open = true; details.querySelector('summary')?.focus(); }
    else report('El control de IA aún no está disponible. Recarga la plataforma.');
  }
  return <aside className={`hni-root${expanded ? ' is-open' : ''}${tucked ? ' is-tucked' : ''}`} aria-label="Isla Hashcod Codespace" data-theme={state.theme || 'dark'} style={{ left: x, top: y, width, '--hni-top': `${y}px` }} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setMode('compact'); requestAnimationFrame(() => toggle.current?.focus()); } }}>
    {!expanded && !tucked && <svg className="hni-contour" viewBox="0 0 308 48" preserveAspectRatio="none" aria-hidden="true"><path d={islandPath(308,48)} /></svg>}
    <header className="hni-header">
      <button type="button" className="hni-toggle" ref={toggle} aria-label={expanded ? 'Minimizar Hashcod Codespace' : 'Abrir Hashcod Codespace'} aria-expanded={expanded} aria-controls="hni-content" onClick={() => setMode(expanded ? 'compact' : 'open')}><NabyMark />{!tucked && <><span className="hni-wordmark">Hashcod<span> Codespace</span></span>{!expanded && <span className="hni-glance" title={summary}>{summary}</span>}{expanded ? <ChevronUp size={15} /> : <ChevronDown size={13} />}</>}</button>
      {expanded && <><button type="button" className="hni-grip" aria-label="Mover isla Hashcod Codespace" title="Arrastra para mover; también puedes usar las flechas" onPointerDown={event => { if (event.button !== 0) return; event.preventDefault(); drag.current = { x: event.clientX, y: event.clientY, left: x, top: y }; event.currentTarget.setPointerCapture(event.pointerId); }} onPointerMove={event => { if (!drag.current) return; move(drag.current.left + event.clientX - drag.current.x, drag.current.top + event.clientY - drag.current.y); }} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} onKeyDown={event => { const moves = { ArrowLeft: [-12,0], ArrowRight: [12,0], ArrowUp: [0,-12], ArrowDown: [0,12] }; if (moves[event.key]) { event.preventDefault(); event.stopPropagation(); move(x+moves[event.key][0], y+moves[event.key][1]); } }}><GripHorizontal size={17} /></button><button type="button" aria-label="Ocultar Hashcod Codespace" title="Ocultar; la música continúa" onClick={() => setMode('tucked')}><X size={16} /></button></>}
    </header>
    <div id="hni-content" className="hni-content" hidden={!expanded}>
      <nav className="hni-tabs" aria-label="Herramientas de NabyScape">{tabs.map(([id,label,Icon]) => <button type="button" key={id} aria-pressed={tab === id} onClick={() => setTab(id)}><Icon size={16} /><span>{label}</span></button>)}</nav>
      <div className="hni-panels">
        <MediaPanel visible={expanded && tab === 'music'} volume={state.volume} onVolume={value => update(current => ({ ...current, volume: value }))} onStatus={setMedia} />
        <div hidden={tab !== 'focus'}><FocusPanel state={state} update={update} now={now} /></div>
        <div hidden={tab !== 'notes'}><NotesPanel state={state} update={update} report={report} /></div>
        <div hidden={tab !== 'tools'}><UtilitiesPanel now={now} report={report} /></div>
        <div className="hni-panel hni-settings" hidden={tab !== 'settings'}><span className="hni-eyebrow">A TU MANERA</span><h3>NabyScape en Hashcod</h3><p>Una adaptación web del proyecto de BillyNabil. Trabaja en la plataforma mientras la isla permanece a mano.</p>
          <label className="hni-field">Apariencia<select aria-label="Apariencia" value={state.theme || 'dark'} onChange={event => { const theme = event.target.value; update(current => ({ ...current, theme })); }}><option value="dark">Negro original</option><option value="light">Claro</option></select></label>
          <button type="button" className="hni-soft" onClick={() => update(current => ({ ...current, x: .5, y: 12 }))}>Centrar arriba</button>
          <button type="button" className="hni-soft" onClick={connectAI}><Bot size={16} />Conectar IA de la plataforma</button>
          <p className="hni-footnote">Usa el Control IA existente y sus permisos. No activa micrófono, lectura de pantalla ni claves de proveedores.</p>
          <details><summary>Funciones nativas de Windows</summary><p>El mezclador del sistema, otras aplicaciones de música, el historial del portapapeles, el monitor de hardware y el asistente nativo requieren la aplicación original. Esta isla reproduce los archivos elegidos aquí.</p><a href="https://github.com/BillyNabil/nabyscape/releases/latest" target="_blank" rel="noopener noreferrer">Ver aplicación para Windows ↗</a></details>
          <p className="hni-footnote">Notas, tareas, relojes y ajustes: almacenamiento local por cuenta. Audio y letras: solo durante esta sesión. No se suben archivos ni notas.</p>
          {!resetConfirm ? <button type="button" className="hni-text-button" onClick={() => setResetConfirm(true)}>Reiniciar datos de esta isla</button> : <div className="hni-reset"><p>¿Borrar las notas, tareas, relojes y ajustes de esta cuenta en este navegador?</p><button type="button" className="hni-soft" onClick={() => setResetConfirm(false)}>Conservar</button><button type="button" className="hni-soft" onClick={() => { blocked.current = false; update(initialState()); setResetConfirm(false); report('Datos de la isla reiniciados.'); }}>Borrar y reiniciar</button></div>}
          <a className="hni-attribution" href="https://github.com/BillyNabil/nabyscape" target="_blank" rel="noopener noreferrer">NabyScape · BillyNabil · MIT ↗</a>
        </div>
      </div>
      {(notice || storageNotice) && <div className="hni-notice" role="status">{<span>{storageNotice || notice}</span>}{!storageNotice && <button type="button" aria-label="Cerrar aviso de NabyScape" onClick={() => report('')}>×</button>}</div>}
    </div>
  </aside>;
}
