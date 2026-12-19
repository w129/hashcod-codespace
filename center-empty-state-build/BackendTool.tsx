import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import BackendIcon from './BackendIcon';
import './backend-tool.css';

// Backend: live view of the platform's runtime primitives (backend-runtime.php): health checks, cron tasks and post-response work.
const API = '/api/backend-runtime/';
const STATUS = { ok: ['Operativo', 'ok'], degraded: ['Degradado', 'warn'], unavailable: ['No disponible', 'bad'] };
const CHECKS = { storage: 'Almacenamiento', disk: 'Espacio en disco', 'constancia-db': 'Base de constancias', crypto: 'Criptografía', supabase: 'Supabase (copias)' };

async function call(path: string, options: Record<string, any> = {}) {
  const response = await fetch(API + path, {
    credentials: 'same-origin', ...options,
    headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
  });
  return { code: response.status, data: await response.json().catch(() => ({})) };
}

export default function BackendTool({ onClose }) {
  const [info, setInfo] = useState<any>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [runs, setRuns] = useState({});            // task -> { ok, text }
  const [auto, setAuto] = useState(true);
  const alive = useRef(true);
  const reduce = useReducedMotion();

  const load = useCallback(async () => {
    const { code, data } = await call('status');
    if (!alive.current) return;
    if (data.ok) { setInfo(data); setError(''); }
    else setError(code === 429 ? 'Demasiadas consultas seguidas. Espera unos segundos.' : code === 403 ? 'Tu periodo Premium+ no está activo.' : 'No se pudo consultar el backend.');
  }, []);

  useEffect(() => { alive.current = true; load(); return () => { alive.current = false; }; }, [load]);
  useEffect(() => {
    if (!auto) return undefined;
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, [auto, load]);
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = event => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = previous; window.removeEventListener('keydown', onKey); };
  }, [onClose]);

  const run = async task => {
    setBusy(task);
    const { code, data } = await call('run', { method: 'POST', body: JSON.stringify({ task }) });
    if (!alive.current) return;
    setBusy('');
    setRuns(current => ({ ...current, [task]: data.ok ? { ok: true, text: `Hecho en ${data.ms} ms · ${JSON.stringify(data.result)}` } : { ok: false, text: code === 429 ? 'Demasiadas ejecuciones seguidas. Espera un minuto.' : data.error || 'La tarea falló.' } }));
    load();
  };
  const origin = typeof location === 'undefined' ? '' : location.origin;
  const [label, tone] = STATUS[info?.status] || ['Consultando…', 'idle'];

  return createPortal(<div className="htk-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <motion.section id="d5BackendTool" className="htk-shell hpx hbk" role="dialog" aria-modal="true" aria-labelledby="hbk-title"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: .985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: reduce ? 0 : .2 }}>
      <header className="htk-header">
        <div className="htk-title-group"><span className="htk-mark"><BackendIcon /></span>
          <div><span className="htk-eyebrow">Hashcod · runtime</span><h2 id="hbk-title">Backend</h2></div></div>
        <button className="htk-icon-button" type="button" aria-label="Cerrar" onClick={onClose}>×</button>
      </header>
      {error && <p className="htk-error" role="alert">{error}</p>}
      <div className="hbk-body">
        <section aria-labelledby="hbk-health">
          <div className="hbk-head"><h3 id="hbk-health">Estado</h3><span className={`hbk-badge hbk-badge--${tone}`} role="status">{label}</span>
            <label className="hbk-auto"><input type="checkbox" checked={auto} onChange={event => setAuto(event.target.checked)} /> Actualizar cada 15 s</label>
            <button type="button" className="htk-button" onClick={load}>Actualizar</button></div>
          <ul className="hbk-checks" aria-label="Comprobaciones de dependencias">
            {info && Object.entries(info.checks as Record<string, any>).map(([name, check]) => <li key={name} data-status={check.status}>
              <span className="hbk-dot" aria-hidden="true" /><b>{CHECKS[name] || name}</b><span>{STATUS[check.status]?.[0] || check.status}</span><small>{check.ms} ms</small></li>)}
          </ul>
          {info && <p className="htk-muted">Comprobado {info.checkedAt.replace('T', ' ').replace('Z', ' UTC')}. Las obligatorias (almacenamiento, disco, criptografía) ponen el servidor «no disponible»; las opcionales lo dejan «degradado».</p>}
          {info && <ul className="hbk-probes" aria-label="Sondas">{info.probes.map(path => <li key={path}><a href={path} target="_blank" rel="noreferrer"><code>{origin + path}</code></a></li>)}</ul>}
        </section>

        <section aria-labelledby="hbk-cron">
          <div className="hbk-head"><h3 id="hbk-cron">Tareas programadas</h3>
            {info && <span className={`hbk-badge hbk-badge--${info.cron.secretConfigured ? 'ok' : 'warn'}`}>{info.cron.secretConfigured ? 'Cron externo activo' : 'Sin HASHCOD_CRON_SECRET'}</span>}</div>
          <ul className="hbk-tasks">
            {info?.cron.tasks.map(task => <li key={task.name}>
              <div><b>{task.name}</b><br /><small>{task.description}</small>{runs[task.name] && <p className={`hbk-run hbk-run--${runs[task.name].ok ? 'ok' : 'bad'}`} role="status">{runs[task.name].text}</p>}</div>
              <button type="button" className="htk-button htk-button--primary" disabled={!!busy} onClick={() => run(task.name)}>{busy === task.name ? 'Ejecutando…' : 'Ejecutar ahora'}</button></li>)}
          </ul>
          <p className="htk-muted">Para programarlas, define <code>HASHCOD_CRON_SECRET</code> en Railway y llama cada tarea desde un servicio Cron:</p>
          <pre className="hbk-code" tabIndex={0}>{`curl -fsS -H "Authorization: Bearer $HASHCOD_CRON_SECRET" \\\n  ${origin}${info?.cron.path || '/_cron/'}constancia-mirror`}</pre>
        </section>

        <section aria-labelledby="hbk-after">
          <div className="hbk-head"><h3 id="hbk-after">Trabajo tras la respuesta</h3></div>
          {info && <dl className="hbk-facts">
            <dt>Modo</dt><dd>{info.after.mode === 'fastcgi' ? 'php-fpm (cierra la conexión al terminar)' : 'Content-Length + cierre de conexión'}</dd>
            <dt>Copia externa de constancias</dt><dd>{info.mirror.configured ? 'Activa' : 'No configurada (depende del volumen)'}</dd>
            <dt>Constancias en cola</dt><dd>{info.mirror.pending}{info.mirror.pending > 0 && ' · se reintentan solas; puedes forzarlo con «constancia-mirror»'}</dd>
          </dl>}
        </section>
      </div>
      <footer className="htk-footer"><span className="htk-muted">Patrones de <a href="https://github.com/farming-labs/farm.js" target="_blank" rel="noopener noreferrer">Farm.js</a> (MIT): after(), health y cron, implementados en PHP.</span></footer>
    </motion.section>
  </div>, document.body);
}
