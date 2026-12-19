import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import AlephIcon from './AlephIcon';
import '../tokenization.css';
import './location-tool.css';

// Ubicación en tiempo real (Aleph map view: MapLibre + OpenFreeMap, github.com/Belluxx/Aleph, MIT).
// 1. Asks the browser for the position and follows it live (watchPosition, high accuracy) on the map.
// 2. As soon as the position is good enough (≤ GOOD_ACCURACY m, or the best one after SETTLE_MS), it captures the
//    view automatically: a PNG of the map with the marker plus a stamp (coordinates, accuracy, time, address).
// 3. Hands that PNG to Files ("hashcod:files-upload"): the usual upload dialog generates its platform code, the
//    uploader's contact details are asked, and the file goes to the cloud. Nothing is uploaded before that step.
const ENGINE_JS = '/components/hashcod-location-map.bundle.js?v=20261101-1';
const ENGINE_CSS = '/components/hashcod-location-map.bundle.css?v=20261101-1';
const GOOD_ACCURACY = 50;        // metres
const SETTLE_MS = 10000;         // after the first fix, capture the best one at the latest after this
const HANDOFF_MS = 1400;

let enginePromise = null;
function loadEngine() {
  if (window.HashcodLocationMap) return Promise.resolve(window.HashcodLocationMap);
  if (enginePromise) return enginePromise;
  enginePromise = new Promise((resolve, reject) => {
    if (!document.querySelector(`link[href="${ENGINE_CSS}"]`)) {
      const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: ENGINE_CSS });
      document.head.appendChild(link);
    }
    const script = Object.assign(document.createElement('script'), { src: ENGINE_JS, async: true });
    script.onload = () => (window.HashcodLocationMap ? resolve(window.HashcodLocationMap) : reject(new Error('engine')));
    script.onerror = () => { enginePromise = null; reject(new Error('engine')); };
    document.head.appendChild(script);
  });
  return enginePromise;
}

const fmt = (n, d = 6) => (Number.isFinite(n) ? n.toFixed(d) : '—');
const meters = m => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);
const stamp = date => date.toLocaleString('es', { dateStyle: 'medium', timeStyle: 'medium' });
const fileStamp = date => { const p = n => String(n).padStart(2, '0'); return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`; };

async function reverseGeocode(lat, lng) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=0&accept-language=es&lat=${lat}&lon=${lng}`;
    const data = await (await fetch(url, { signal: controller.signal, credentials: 'omit' })).json();
    return typeof data?.display_name === 'string' ? data.display_name : '';
  } catch { return ''; } finally { clearTimeout(timer); }
}

const PROBLEMS = {
  unsupported: ['Tu navegador no permite ubicación', 'Abre la plataforma en un navegador actualizado (Chrome, Safari, Firefox o Edge).'],
  insecure: ['La ubicación necesita una conexión segura', 'Abre la plataforma con https:// para poder compartir tu ubicación.'],
  denied: ['Permiso de ubicación bloqueado', 'Permite la ubicación para este sitio: toca el candado junto a la dirección › Permisos › Ubicación › Permitir, y vuelve a intentarlo. En el teléfono, revisa también que la ubicación del sistema esté activada.'],
  unavailable: ['No se pudo obtener tu ubicación', 'Activa el GPS o la ubicación del dispositivo y vuelve a intentarlo, mejor cerca de una ventana o al aire libre.'],
  timeout: ['La ubicación tardó demasiado', 'Revisa que la ubicación esté activada y vuelve a intentarlo.'],
  map: ['No se pudo cargar el mapa', 'Revisa tu conexión a internet y vuelve a intentarlo.'],
  capture: ['No se pudo capturar la ubicación', 'Vuelve a intentarlo; si continúa, recarga la página.'],
};

export default function LocationTool({ onClose }) {
  const reduce = useReducedMotion();
  const [phase, setPhase] = useState('starting');   // starting | locating | live | capturing | captured | handed | problem
  const [problem, setProblem] = useState('');
  const [fix, setFix] = useState(null);               // { lat, lng, accuracy, at }
  const [shot, setShot] = useState(null);             // { file, url }
  const [handoffError, setHandoffError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const dialog = useRef<HTMLElement>(null), mapBox = useRef(null), engine = useRef(null), watch = useRef(null);
  const best = useRef(null), firstFixAt = useRef(0), captured = useRef(false), alive = useRef(true), settleTimer = useRef(0), handoffTimer = useRef(0);

  const stopWatching = () => { if (watch.current !== null) { navigator.geolocation?.clearWatch(watch.current); watch.current = null; } clearTimeout(settleTimer.current); };

  // Modal behaviour shared with the other platform tools: the page behind is inert, focus returns on close.
  useLayoutEffect(() => {
    const previousFocus = document.activeElement as HTMLElement;
    const targets = Array.from(document.querySelectorAll<HTMLElement>('body > main, body > footer'));
    const states = targets.map(n => n.inert), overflow = document.body.style.overflow;
    targets.forEach(n => { n.inert = true; }); document.body.style.overflow = 'hidden';
    return () => { targets.forEach((n, i) => { n.inert = states[i]; }); document.body.style.overflow = overflow; previousFocus?.focus?.(); };
  }, []);
  useEffect(() => () => { alive.current = false; stopWatching(); clearTimeout(handoffTimer.current); engine.current?.destroy(); }, []);
  useEffect(() => { dialog.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus(); }, [phase]);
  useEffect(() => () => { if (shot?.url) URL.revokeObjectURL(shot.url); }, [shot]);

  const fail = useCallback(kind => { if (!alive.current) return; stopWatching(); setProblem(kind); setPhase('problem'); }, []);

  const capture = useCallback(async () => {
    const position = best.current;
    if (!position || captured.current || !engine.current) return;
    captured.current = true;
    stopWatching();
    setPhase('capturing');
    try {
      const when = new Date(position.at);
      const address = await reverseGeocode(position.lat, position.lng);
      if (!alive.current) return;
      const blob = await engine.current.capture({
        title: 'Hashcod · Ubicación capturada',
        lines: [
          `Latitud ${fmt(position.lat)} · Longitud ${fmt(position.lng)} · Precisión ±${meters(position.accuracy)}`,
          `${stamp(when)} (${Intl.DateTimeFormat().resolvedOptions().timeZone || 'hora local'})`,
          ...(address ? [address.length > 110 ? address.slice(0, 107) + '…' : address] : []),
        ],
      });
      if (!alive.current) return;
      const file = new File([blob], `ubicacion-${fileStamp(when)}.png`, { type: 'image/png', lastModified: when.getTime() });
      setShot({ file, url: URL.createObjectURL(blob), address });
      setPhase('captured');
      handoffTimer.current = setTimeout(() => handOff(file), reduce ? 400 : HANDOFF_MS);
    } catch {
      captured.current = false;
      fail('capture');
    }
  }, [fail, reduce]); // eslint-disable-line react-hooks/exhaustive-deps

  function handOff(file) {
    if (!alive.current) return;
    const detail = { file, source: 'location', accepted: false, reason: '' };
    window.dispatchEvent(new CustomEvent('hashcod:files-upload', { detail }));
    if (detail.accepted) { setPhase('handed'); onClose(); return; }
    setHandoffError(detail.reason || 'Files no está disponible ahora. Descarga la imagen y súbela desde Files.');
  }

  // Start: map engine + live position. `attempt` restarts everything after a problem.
  useEffect(() => {
    captured.current = false; best.current = null; firstFixAt.current = 0;
    setFix(null); setShot(null); setHandoffError(''); setProblem('');
    if (!('geolocation' in navigator)) { fail('unsupported'); return undefined; }
    if (!window.isSecureContext) { fail('insecure'); return undefined; }
    setPhase('locating');
    let cancelled = false;
    (async () => {
      try {
        const state = await navigator.permissions?.query({ name: 'geolocation' }).catch(() => null);
        if (state?.state === 'denied') { fail('denied'); return; }
      } catch { /* the watch below reports it */ }
      try {
        const api = await loadEngine();
        if (cancelled || !alive.current) return;
        engine.current?.destroy();
        engine.current = await api.create(mapBox.current, { onError: () => {} });
        if (cancelled || !alive.current) { engine.current?.destroy(); return; }
        if (best.current) engine.current.setPosition(best.current.lng, best.current.lat, best.current.accuracy);
      } catch { if (!cancelled) fail('map'); return; }
    })();
    watch.current = navigator.geolocation.watchPosition(position => {
      if (!alive.current || captured.current) return;
      const next = { lat: position.coords.latitude, lng: position.coords.longitude, accuracy: position.coords.accuracy || 9999, at: position.timestamp || Date.now() };
      if (!best.current || next.accuracy <= best.current.accuracy || next.at - best.current.at > 15000) best.current = next;
      setFix(next);
      setPhase('live');
      engine.current?.setPosition(next.lng, next.lat, next.accuracy);
      if (!firstFixAt.current) {
        firstFixAt.current = Date.now();
        settleTimer.current = setTimeout(() => { if (engine.current) capture(); }, SETTLE_MS);
      }
      if (best.current.accuracy <= GOOD_ACCURACY && engine.current) capture();
    }, error => {
      if (!alive.current || captured.current) return;
      fail(error.code === 1 ? 'denied' : error.code === 3 ? 'timeout' : 'unavailable');
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
    return () => { cancelled = true; stopWatching(); };
  }, [attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  // The engine may finish loading after a good fix arrived: capture then.
  useEffect(() => {
    if (phase !== 'live' || captured.current || !engine.current || !best.current) return undefined;
    const id = setInterval(() => { if (engine.current && best.current && (best.current.accuracy <= GOOD_ACCURACY || Date.now() - firstFixAt.current >= SETTLE_MS)) capture(); }, 500);
    return () => clearInterval(id);
  }, [phase, capture]);

  const busy = phase === 'capturing';
  const close = () => { if (!busy) onClose(); };
  const statusText = phase === 'starting' || phase === 'locating' ? 'Esperando tu ubicación…'
    : phase === 'live' ? (fix && fix.accuracy <= GOOD_ACCURACY ? 'Ubicación precisa: capturando…' : `Afinando la precisión (±${fix ? meters(fix.accuracy) : '—'})…`)
    : phase === 'capturing' ? 'Capturando la ubicación…'
    : phase === 'captured' ? (handoffError ? 'Captura lista' : 'Captura lista: abriendo Files para darte su código…') : '';

  return createPortal(<div className="htk-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
    <motion.section ref={dialog} id="d5LocationTool" className="htk-shell htk-shell--wide hloc" role="dialog" aria-modal="true" aria-labelledby="hloc-title" aria-describedby="hloc-status"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: .985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: reduce ? 0 : .2 }}
      onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); close(); }
        if (event.key !== 'Tab') return;
        const nodes = Array.from(dialog.current.querySelectorAll<HTMLElement>('button:not([disabled]),a[href]'));
        if (!nodes.length) return;
        if (event.shiftKey && document.activeElement === nodes[0]) { event.preventDefault(); nodes.at(-1).focus(); }
        else if (!event.shiftKey && document.activeElement === nodes.at(-1)) { event.preventDefault(); nodes[0].focus(); }
      }}>
      <header className="htk-header">
        <div className="htk-title-group"><span className="htk-mark hloc-mark"><AlephIcon /></span>
          <div><span className="htk-eyebrow">Hashcod · Aleph</span><h2 id="hloc-title">Ubicación en tiempo real</h2></div></div>
        <button className="htk-icon-button" type="button" aria-label="Cerrar ubicación" disabled={busy} onClick={close}>×</button>
      </header>

      {phase === 'problem' ? <div className="hloc-problem" role="alert">
        <span className="hloc-problem__icon" aria-hidden="true"><AlephIcon /></span>
        <h3>{PROBLEMS[problem]?.[0] || 'Algo salió mal'}</h3>
        <p className="htk-muted">{PROBLEMS[problem]?.[1]}</p>
        <div className="hloc-actions"><button type="button" className="htk-button" onClick={onClose}>Cerrar</button>
          {!['unsupported', 'insecure'].includes(problem) && <button type="button" data-autofocus className="htk-button htk-button--primary" onClick={() => setAttempt(n => n + 1)}>Volver a intentar</button>}</div>
      </div> : <>
        <div className="hloc-stage">
          <div ref={mapBox} className="hloc-map" aria-label="Mapa con tu ubicación" role="img" hidden={phase === 'captured'} />
          {phase === 'captured' && shot && <motion.img className="hloc-shot" src={shot.url} alt={`Captura de tu ubicación: latitud ${fmt(best.current?.lat)}, longitud ${fmt(best.current?.lng)}`}
            initial={reduce ? false : { opacity: 0, scale: .98 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: .25 }} />}
          {(phase === 'starting' || phase === 'locating') && <div className="hloc-veil"><span className="hloc-spinner" aria-hidden="true" /><span>Permite el acceso a tu ubicación cuando el navegador lo pida.</span></div>}
          {phase === 'live' && <span className="hloc-live"><i aria-hidden="true" />En vivo</span>}
          {phase === 'capturing' && <div className="hloc-veil hloc-veil--flash"><span className="hloc-spinner" aria-hidden="true" /><span>Capturando…</span></div>}
        </div>
        <dl className="hloc-readout">
          <div><dt>Latitud</dt><dd>{fmt(fix?.lat)}</dd></div>
          <div><dt>Longitud</dt><dd>{fmt(fix?.lng)}</dd></div>
          <div><dt>Precisión</dt><dd className={fix && fix.accuracy <= GOOD_ACCURACY ? 'hloc-good' : ''}>{fix ? `±${meters(fix.accuracy)}` : '—'}</dd></div>
          <div><dt>Hora</dt><dd>{fix ? new Date(fix.at).toLocaleTimeString('es') : '—'}</dd></div>
        </dl>
        {shot?.address && phase === 'captured' && <p className="hloc-address">{shot.address}</p>}
        <p id="hloc-status" className="hloc-status" role="status" aria-live="polite">{statusText}</p>
        {handoffError && <p className="htk-error" role="alert">{handoffError}</p>}
        <footer className="htk-footer">
          <span className="htk-muted hloc-foot">Se captura sola al tener tu ubicación. Luego Files le asigna su código. Mapa © OpenStreetMap · OpenFreeMap.</span>
          <span className="htk-footer-actions">
            {phase === 'live' && <button type="button" data-autofocus className="htk-button htk-button--primary" onClick={capture}>Capturar ahora</button>}
            {phase === 'captured' && shot && <a className="htk-button" href={shot.url} download={shot.file.name}>Descargar imagen</a>}
            {phase === 'captured' && handoffError && <button type="button" className="htk-button htk-button--primary" data-autofocus onClick={() => { setHandoffError(''); handOff(shot.file); }}>Reintentar</button>}
            {phase === 'captured' && !handoffError && <button type="button" data-autofocus className="htk-button htk-button--primary" onClick={() => { clearTimeout(handoffTimer.current); handOff(shot.file); }}>Subir y obtener código</button>}
            {phase !== 'captured' && <button type="button" className="htk-button" disabled={busy} onClick={close}>Cancelar</button>}
          </span>
        </footer>
      </>}
    </motion.section>
  </div>, document.body);
}
