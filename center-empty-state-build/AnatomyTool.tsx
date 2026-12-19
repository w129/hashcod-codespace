import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import AnatomyIcon from './AnatomyIcon';
import { buildRackFigure, moduleTone } from './anatomy-renderer';
import { OBJECTS } from './anatomy-objects/index.js';
import { springController } from './anatomy-objects/mechanism.js';
import './tokenization.css';
import './anatomy-tool.css';

// Anatomy (Toolbook slot 3-3): the wheresryan22/anatomy skill (MIT), adapted as a Toolbook tool. "Galería"
// loads 7 of the project's own prebuilt, interactive isometric figures (third_party/anatomy/examples/, served
// as real same-origin CSS/SVG/JS so their own scripts run under this platform's strict CSP — no iframes,
// since frame-ancestors 'none' already blocks every page here from being framed, including by itself).
// "Generador" asks an LLM (the same BYOK key as Cuaderno de IA / Diagramas) to describe a new figure as
// bounded JSON, then draws it with the real projection/shading math in ./anatomy-kit/.
const GALLERY = [
  { slug: 'dial-indicator', title: 'Indicador de cuadrante', hint: 'Desliza el carro o usa las flechas: la aguja lee la altura de cada bloque.' },
  { slug: 'push-button', title: 'Pulsador industrial', hint: 'Un botón de parada de emergencia con guarda y resorte.' },
  { slug: 'desk-computer', title: 'Computadora de escritorio', hint: 'Escribe en el teclado: el texto aparece en la pantalla CRT del gabinete.' },
  { slug: 'arcade-cabinet', title: 'Gabinete arcade', hint: 'Una moneda cae por la ranura y enciende la pantalla de la máquina.' },
  { slug: 'raptor-engine', title: 'Motor Raptor 2', hint: 'Pasa el cursor para desarmarlo en 11 conjuntos; enciéndelo para ver el penacho.' },
  { slug: 'ripple-tank', title: 'Tanque de ondas', hint: 'Dos generadores crean ondas que interfieren sobre la pantalla de papel.' },
  { slug: 'turning-dial', title: 'Dial de combinación', hint: 'Arrastra el dial: una mano robótica lo gira en 3D real.' },
];
const ASSET_BASE = '/third_party/anatomy/examples/';
const PROVIDERS = {
  anthropic: { label: 'Anthropic', model: 'claude-sonnet-5-5', hint: 'sk-ant-…' },
  openai: { label: 'OpenAI', model: 'gpt-4o', hint: 'sk-…' },
  openrouter: { label: 'OpenRouter (cientos de modelos)', model: 'anthropic/claude-sonnet-5-5', hint: 'sk-or-…' },
};

async function api(path: string, options: Record<string, any> = {}) {
  const response = await fetch(path, {
    credentials: 'same-origin', ...options,
    headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}

function GalleryViewer({ figure, onClose }) {
  const containerRef = useRef(null);
  const reduce = useReducedMotion();
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    const container = containerRef.current;
    setError('');
    // The platform's CSP has no 'unsafe-inline' for style-src: a runtime-injected <style> tag (no nonce) is
    // silently dropped by the browser, which is exactly what left every figure unshaded (plain black fills).
    // A <link rel="stylesheet"> to the same-origin .css file is a normal 'self' resource, so it isn't affected.
    fetch(`${ASSET_BASE}${figure.slug}.svg`, { credentials: 'same-origin' }).then(r => { if (!r.ok) throw new Error('svg'); return r.text(); })
      .then(svg => new Promise((resolve, reject) => {
        if (cancelled || !container) return;
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = `${ASSET_BASE}${figure.slug}.css`;
        // The original page always has its <style> in <head>, parsed before <body> runs any script, so sizes
        // read via getBoundingClientRect() inside these scripts (e.g. to size a WebGL canvas) are already
        // correct. Wait for the stylesheet to actually apply before mounting the SVG and running its script,
        // or those reads happen against pre-CSS (zero/garbage) layout.
        link.onload = resolve;
        link.onerror = () => reject(new Error('css'));
        container.replaceChildren(link);
      }).then(() => {
        if (cancelled || !container) return;
        const stage = document.createElement('div');
        stage.className = 'iso';
        stage.dataset.theme = 'light';
        stage.innerHTML = svg;
        container.appendChild(stage);
        const script = document.createElement('script');
        script.type = 'module';
        // Cache-bust so reopening the same figure re-executes its top-level setup (modules are cached by URL).
        script.src = `${ASSET_BASE}${figure.slug}.js?open=${Date.now()}`;
        container.appendChild(script);
      }))
      .catch(() => { if (!cancelled) setError('No se pudo cargar esta figura. Inténtalo de nuevo.'); });
    return () => { cancelled = true; if (container) container.replaceChildren(); };
  }, [figure.slug]);

  return <div className="an-viewer" role="dialog" aria-modal="true" aria-label={figure.title}>
    <div className="an-viewer-head"><h3>{figure.title}</h3><button type="button" className="htk-icon-button" aria-label="Cerrar figura" onClick={onClose}>×</button></div>
    <p className="an-viewer-hint">{figure.hint}</p>
    {error ? <p className="htk-error" role="alert">{error}</p> : <div className="an-viewer-stage" ref={containerRef} />}
  </div>;
}

// One of the 20 original objects (center-empty-state-build/anatomy-objects/): built directly with the real
// kit (no fetch, no CSP concerns — it's ordinary bundled JS), mounted here and driven by the shared
// press/slide spring controller so the mechanism is genuinely interactive, not a canned animation.
function ObjectViewer({ object, onClose }) {
  const containerRef = useRef(null);
  const [readoutText, setReadoutText] = useState('');

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const built = object.build();
    const stage = document.createElement('div');
    stage.className = 'iso';
    stage.dataset.theme = 'light';
    stage.innerHTML = built.svg;
    container.replaceChildren(stage);
    const controller = springController({
      container: stage, mode: object.mode,
      onUpdate: value => { built.applyState(stage, value); if (built.readout) setReadoutText(built.readout(value)); },
    });
    return () => { controller.destroy(); container.replaceChildren(); };
  }, [object.slug]);

  return <div className="an-viewer" role="dialog" aria-modal="true" aria-label={object.title}>
    <div className="an-viewer-head"><h3>{object.title}</h3><button type="button" className="htk-icon-button" aria-label="Cerrar figura" onClick={onClose}>×</button></div>
    <p className="an-viewer-hint">{object.hint}</p>
    <div className="an-viewer-stage" ref={containerRef} tabIndex={0} />
    {readoutText && <p className="an-readout" role="status">{readoutText}</p>}
  </div>;
}

function Generator({ configured, onConfigured }) {
  const [provider, setProvider] = useState('anthropic');
  const [model, setModel] = useState(PROVIDERS.anthropic.model);
  const [apiKey, setApiKey] = useState('');
  const [consent, setConsent] = useState(false);
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyError, setKeyError] = useState('');
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [scene, setScene] = useState(null);
  const [active, setActive] = useState(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  async function connect(event) {
    event.preventDefault();
    if (keyBusy || !apiKey.trim() || !consent) return;
    setKeyBusy(true); setKeyError('');
    const { data } = await api('/api/notebook-ai/key', { method: 'POST', body: JSON.stringify({ provider, model, apiKey: apiKey.trim(), consent: true }) });
    if (!alive.current) return;
    setKeyBusy(false);
    if (data.ok) { setApiKey(''); onConfigured(true); } else setKeyError(data.error || 'No se pudo validar la clave.');
  }

  async function generate(event) {
    event.preventDefault();
    if (busy || !prompt.trim()) return;
    setBusy(true); setError(''); setScene(null); setActive(null);
    const { status, data } = await api('/api/anatomy/generate', { method: 'POST', body: JSON.stringify({ prompt: prompt.trim() }) });
    if (!alive.current) return;
    setBusy(false);
    if (data.ok) setScene(data.scene);
    else setError(status === 401 ? 'Conecta tu clave de API primero.' : data.error || 'No se pudo generar la figura.');
  }

  const figure = scene ? buildRackFigure(scene) : null;
  const activeModule = active !== null && figure ? figure.layout[active] : null;

  if (!configured) {
    return <form className="an-key-form" onSubmit={connect}>
      <p className="an-key-intro">Conecta tu clave de API (la misma que usas en Cuaderno de IA o Diagramas) para generar figuras nuevas.</p>
      <label className="htk-label" htmlFor="an-provider">Proveedor</label>
      <select id="an-provider" value={provider} onChange={event => { setProvider(event.target.value); setModel(PROVIDERS[event.target.value].model); }}>
        {Object.entries(PROVIDERS).map(([id, info]) => <option key={id} value={id}>{info.label}</option>)}
      </select>
      <label className="htk-label" htmlFor="an-model">Modelo</label>
      <input id="an-model" value={model} onChange={event => setModel(event.target.value)} />
      <label className="htk-label" htmlFor="an-key">Clave de API</label>
      <input id="an-key" type="password" autoComplete="off" spellCheck={false} placeholder={PROVIDERS[provider].hint} value={apiKey} onChange={event => setApiKey(event.target.value)} />
      <label className="an-consent"><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} /> Autorizo enviar mis solicitudes a este proveedor con mi clave.</label>
      {keyError && <p className="htk-error" role="alert">{keyError}</p>}
      <button type="submit" className="htk-button htk-button--primary" disabled={keyBusy || !apiKey.trim() || !consent}>{keyBusy ? 'Validando…' : 'Validar y conectar'}</button>
    </form>;
  }

  return <div className="an-generator">
    <form onSubmit={generate}>
      <label className="htk-label" htmlFor="an-prompt">Describe la idea técnica</label>
      <textarea id="an-prompt" rows={3} maxLength={600} placeholder="p. ej. cómo funciona un limitador de tasa de cubeta de tokens" value={prompt} onChange={event => setPrompt(event.target.value)} />
      <button type="submit" className="htk-button htk-button--primary" disabled={busy || !prompt.trim()}>{busy ? 'Diseñando la figura…' : 'Generar figura'}</button>
    </form>
    {error && <p className="htk-error" role="alert">{error}</p>}
    {figure && <figure className="an-figure">
      <div className="an-figure-stage iso" data-theme="light" dangerouslySetInnerHTML={{ __html: figure.svg }}
        onMouseOver={event => { const g = (event.target as HTMLElement).closest<HTMLElement>('.anatomy-module'); if (g) setActive(Number(g.dataset.index)); }}
        onMouseLeave={() => setActive(null)} />
      <figcaption>
        <h4>{scene.title}</h4>
        <p className="an-hint">{scene.hint}</p>
        <p className="an-readout" role="status">{activeModule ? `${activeModule.label}: ${activeModule.readout || 'sin lectura'}` : 'Pasa el cursor sobre un módulo para leerlo.'}</p>
      </figcaption>
    </figure>}
  </div>;
}

export default function AnatomyTool({ onClose }) {
  const [tab, setTab] = useState('gallery');
  const [viewer, setViewer] = useState(null);
  const [configured, setConfigured] = useState(null);
  const reduce = useReducedMotion();
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    api('/api/anatomy/status').then(({ data }) => { if (alive.current) setConfigured(data.ok ? !!data.configured : false); });
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = event => { if (event.key === 'Escape') { if (viewer) setViewer(null); else onClose(); } };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = previous; window.removeEventListener('keydown', onKey); };
  }, [onClose, viewer]);

  return createPortal(<div className="htk-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <motion.section id="d5AnatomyTool" className="htk-shell an" role="dialog" aria-modal="true" aria-labelledby="an-title"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: .985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: reduce ? 0 : .2 }}>
      <header className="htk-header">
        <div className="htk-title-group"><span className="htk-mark"><AnatomyIcon /></span>
          <div><span className="htk-eyebrow">Hashcod · Toolbook 11</span><h2 id="an-title">Anatomy</h2></div></div>
        <button className="htk-icon-button" type="button" aria-label="Cerrar" onClick={onClose}>×</button>
      </header>
      <div className="an-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'gallery'} onClick={() => setTab('gallery')}>Galería</button>
        <button type="button" role="tab" aria-selected={tab === 'generator'} onClick={() => setTab('generator')}>Generador</button>
      </div>
      {tab === 'gallery' && <div className="an-body">
        <p className="an-source">7 figuras isométricas del proyecto <a href="https://github.com/wheresryan22/anatomy" target="_blank" rel="noreferrer">wheresryan22/anatomy</a> (MIT), funcionando con su propio código, y 20 objetos propios con el mismo kit.</p>
        <ul className="an-gallery" role="list">
          {GALLERY.map(figure => <li key={figure.slug}><button type="button" className="an-card" onClick={() => setViewer({ kind: 'vendored', ...figure })}><AnatomyIcon /><span className="an-card-title">{figure.title}</span><span className="an-card-hint">{figure.hint}</span></button></li>)}
          {OBJECTS.map(object => <li key={object.slug}><button type="button" className="an-card" onClick={() => setViewer({ kind: 'object', ...object })}><AnatomyIcon /><span className="an-card-title">{object.title}</span><span className="an-card-hint">{object.hint}</span></button></li>)}
        </ul>
        {viewer?.kind === 'vendored' && <GalleryViewer figure={viewer} onClose={() => setViewer(null)} />}
        {viewer?.kind === 'object' && <ObjectViewer object={viewer} onClose={() => setViewer(null)} />}
      </div>}
      {tab === 'generator' && <div className="an-body">
        {configured === null ? <p className="htk-muted">Consultando tu clave…</p> : <Generator configured={configured} onConfigured={setConfigured} />}
      </div>}
    </motion.section>
  </div>, document.body);
}
