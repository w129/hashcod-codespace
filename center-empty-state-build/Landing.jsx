import React, { useEffect, useMemo, useRef, useState } from 'react';
import HashcodLogo from './HashcodLogo';
import './landing.css';

// The first page of Hashcod Codespace: what a visitor sees before creating an account or signing in. It scrolls, every figure on
// it is live (GET /api/public/overview: public aggregates only) and every button leads to the existing account screen.
// Structure studied from the reference the owner sent (a developer platform's home page: big headline with call to action, a
// product window, a live activity ribbon, platform sections with small product UIs, figures, a closing call and a link-rich
// footer) and rebuilt as an original page in Hashcod's own brand, words, logo, panda and data — none of the reference's copy,
// artwork or marks. Motion follows Watermelon UI's reveal-on-scroll and marquee patterns; all of it stops with reduced motion.

const DISMISSED_KEY = 'hashcodLandingDone';
export const START_MODE_KEY = 'hashcodAuthStartMode';
const nf = new Intl.NumberFormat('es');
const ago = s => { const m = Math.max(1, Math.round((Date.now() / 1000 - s) / 60)); return m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} d`; };

/** Visitor → account screen, in the mode the button promised. */
function go(mode) {
  try { sessionStorage.setItem(DISMISSED_KEY, '1'); sessionStorage.setItem(START_MODE_KEY, mode); } catch (_) { /* private window: the account screen opens in its default mode */ }
  window.dispatchEvent(new CustomEvent('hashcod:landing-done', { detail: { mode } }));
}

/** Reveal when scrolled into view (once). */
function useReveal() {
  const ref = useRef(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { node.dataset.in = 'true'; return undefined; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { node.dataset.in = 'true'; io.disconnect(); } }, { root: node.closest('.hlp'), threshold: 0.12 });
    io.observe(node);
    return () => io.disconnect();
  }, []);
  return ref;
}
const Reveal = ({ as: Tag = 'div', className = '', children, ...rest }) => { const ref = useReveal(); return <Tag ref={ref} className={`hlp-reveal ${className}`} {...rest}>{children}</Tag>; };

// ---------------------------------------------------------------- the panda (the platform's own mascot, looking at the pointer)

const CELLS = { 'up-left': 0, up: 1, 'up-right': 2, left: 3, center: 4, right: 5, 'down-left': 6, down: 7, 'down-right': 8 };
const ORDER = ['right', 'down-right', 'down', 'down-left', 'left', 'up-left', 'up', 'up-right'];
function Panda({ className = '', size = 112 }) {
  const ref = useRef(null);
  const [dir, setDir] = useState('center');
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    let frame = 0;
    const onMove = e => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const r = ref.current?.getBoundingClientRect();
        if (!r) return;
        const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
        if (Math.hypot(dx, dy) < 70) { setDir('center'); return; }
        const sector = Math.round(Math.atan2(dy, dx) / (Math.PI / 4));
        setDir(ORDER[(sector + 8) % 8]);
      });
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => { window.removeEventListener('pointermove', onMove); cancelAnimationFrame(frame); };
  }, []);
  const i = CELLS[dir];
  return <span ref={ref} className={`hlp-panda ${className}`} aria-hidden="true" style={{ width: size, height: size, backgroundImage: "url('/mascots/panda-directions.webp')", backgroundPosition: `${(i % 3) * 50}% ${Math.floor(i / 3) * 50}%` }} />;
}

// ---------------------------------------------------------------- small icons (stroke, 24 grid)

const I = ({ d, size = 16 }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{[].concat(d).map((p, k) => <path key={k} d={p} />)}</svg>;
const P = {
  home: 'M3 11l9-8 9 8v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1z', book: ['M4 5a2 2 0 012-2h13v16H6a2 2 0 00-2 2z', 'M4 19V5'], seal: ['M12 2l2.4 2.1 3.2-.3.9 3.1 2.7 1.7-1.2 3 1.2 3-2.7 1.7-.9 3.1-3.2-.3L12 22l-2.4-2.1-3.2.3-.9-3.1-2.7-1.7 1.2-3-1.2-3 2.7-1.7.9-3.1 3.2.3z', 'M8.5 12l2.5 2.5 4.5-5'],
  term: ['M4 5h16v14H4z', 'M8 10l2 2-2 2', 'M13 14h3'], cloud: 'M7 18a4 4 0 010-8 6 6 0 0111.5 1.5A3.5 3.5 0 0118 18z', mail: ['M3 6h18v12H3z', 'M3 7l9 6 9-6'], search: ['M11 4a7 7 0 100 14 7 7 0 000-14z', 'M20 20l-4-4'],
  server: ['M4 4h16v6H4z', 'M4 14h16v6H4z', 'M8 7h.01M8 17h.01'], rocket: ['M5 15c-1.5 1.5-2 5-2 5s3.5-.5 5-2', 'M9 15l-3-3 6-7c2-2 6-3 7-2 1 1 0 5-2 7z', 'M14 9.5h.01'], key: ['M15 7a4 4 0 11-3.5 6.1L4 20.5V22h3v-2h2v-2h2l.5-.5', 'M16 8h.01'],
  check: 'M5 12l4 4 10-10', dot: 'M12 12h.01', bolt: 'M13 2L4 14h7l-1 8 9-12h-7z', shield: ['M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z', 'M9 12l2 2 4-4'], arrow: 'M5 12h14M13 6l6 6-6 6', spark: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z',
  user: ['M12 12a4 4 0 100-8 4 4 0 000 8z', 'M4 21a8 8 0 0116 0'], globe: ['M12 3a9 9 0 100 18 9 9 0 000-18z', 'M3 12h18', 'M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18'],
};

// ---------------------------------------------------------------- the product window (an illustration: the steps are the real ones)

const STEPS = [
  ['Calculando la huella SHA-512 en tu navegador', 'el archivo no sale de tu equipo'],
  ['Sello de tiempo RFC 3161', 'autoridad de sellado de tiempo'],
  ['Firma poscuántica ML-DSA-87 + Ed448', 'claves de la cuenta xu.dni'],
  ['Asiento en el registro encadenado', 'cada asiento enlaza el anterior'],
  ['Anclaje en Bitcoin con OpenTimestamps', 'confirmación en unas horas'],
];
function ProductWindow() {
  const [n, setN] = useState(0);
  const ref = useRef(null);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setN(STEPS.length); return undefined; }
    let timer = 0, started = false;
    const tick = () => setN(v => { const next = v >= STEPS.length + 3 ? 0 : v + 1; timer = setTimeout(tick, next === 0 ? 600 : 1100); return next; });
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting && !started) { started = true; timer = setTimeout(tick, 500); } }, { root: ref.current?.closest('.hlp'), threshold: .3 });
    if (ref.current) io.observe(ref.current);
    return () => { io.disconnect(); clearTimeout(timer); };
  }, []);
  const done = Math.min(n, STEPS.length);
  const sealed = done === STEPS.length;
  return <div className="hlp-window" ref={ref} role="img" aria-label="Ilustración: Hashcod Codespace sellando la versión de una obra paso a paso, con la vista previa de su constancia">
    <aside className="hlp-win-side" aria-hidden="true">
      <div className="hlp-win-tools"><i /><i /><i /></div>
      {[[P.home, 'Inicio'], [P.book, 'Toolbook'], [P.seal, 'Constancias', true], [P.term, 'Ubuntu'], [P.cloud, 'Cloud Services'], [P.mail, 'Mailflare'], [P.search, 'Sherlock']].map(([d, label, on]) =>
        <span key={label} className="hlp-win-nav" data-on={on ? 'true' : undefined}><I d={d} />{label}</span>)}
      <span className="hlp-win-group">Proyectos</span>
      <span className="hlp-win-nav"><I d={P.dot} />mi-tienda</span>
      <span className="hlp-win-nav" data-on="true"><I d={P.rocket} />app-reservas</span>
    </aside>
    <div className="hlp-win-main" aria-hidden="true">
      <div className="hlp-win-title">Sellar app-reservas v1.2</div>
      <p className="hlp-win-bubble">sellar app-reservas-1.2.zip con procedencia: asistido por IA</p>
      <p className="hlp-win-say">Voy a registrar la versión 1.2. Nada de tu código sale del navegador: solo su huella.</p>
      <ul className="hlp-win-steps">
        {STEPS.map(([t, s], k) => <li key={t} data-state={k < done ? 'done' : k === done ? 'now' : 'wait'}><span className="hlp-step-mark">{k < done ? <I d={P.check} size={13} /> : <i />}</span><span><b>{t}</b><small>{s}</small></span></li>)}
      </ul>
      <p className="hlp-win-say" data-show={sealed}>Listo. La constancia es verificable por cualquiera con su número o su QR.</p>
    </div>
    <div className="hlp-win-preview" aria-hidden="true">
      <div className="hlp-win-url"><I d={P.shield} size={13} />hashcodcodespace.dev/verificar</div>
      <div className="hlp-cert" data-sealed={sealed}>
        <div className="hlp-cert-head"><HashcodLogo className="hlp-cert-logo" /><span className="hlp-chip">Ejemplo</span></div>
        <p className="hlp-cert-kicker">Constancia de registro</p>
        <p className="hlp-cert-num">HC-2026-······</p>
        <dl>
          <div><dt>Obra</dt><dd>app-reservas · v1.2</dd></div>
          <div><dt>Tipo</dt><dd>Código</dd></div>
          <div><dt>Uso de IA</dt><dd>Asistido</dd></div>
          <div><dt>Firma</dt><dd>ML-DSA-87 + Ed448</dd></div>
        </dl>
        <div className="hlp-cert-foot"><span className="hlp-qr">{Array.from({ length: 49 }, (_, k) => <i key={k} data-on={[0, 1, 2, 4, 6, 7, 9, 13, 14, 15, 16, 18, 20, 22, 24, 26, 28, 30, 31, 33, 35, 36, 38, 40, 42, 43, 44, 46, 48].includes(k)} />)}</span>
          <span className="hlp-cert-state"><i />{sealed ? 'Vigente · sellada' : 'Sellando…'}</span></div>
      </div>
    </div>
  </div>;
}

// ---------------------------------------------------------------- mini product UIs for the sections

function DeployCard() {
  return <div className="hlp-mini hlp-mini--deploy" aria-hidden="true">
    <p className="hlp-mini-head"><span className="hlp-ok"><I d={P.check} size={12} /></span><b>Plataforma en línea</b><small>4 pasos correctos</small></p>
    {[['Construir', 'Nixpacks · 41 s'], ['Probar', 'correcto en 6 s'], ['Publicar', 'imagen lista'], ['Desplegar', 'https con certificado']].map(([a, b]) =>
      <p key={a} className="hlp-mini-row"><span className="hlp-ok hlp-ok--line"><I d={P.check} size={11} /></span><b>{a}</b><small>{b}</small><em>Detalles</em></p>)}
    <p className="hlp-mini-foot"><b>tienda-0009.tu-dominio</b> · un proyecto por cuenta DNI</p>
  </div>;
}
function KeyCard() {
  return <div className="hlp-mini hlp-mini--key" aria-hidden="true">
    <p className="hlp-mini-file"><I d={P.key} size={15} /><b>xu.dni</b><small>tu llave privada</small></p>
    <pre>{`{
  "type": "hashcod_pq_key",
  "mldsa87": "ML-DSA-87 · NIST nivel 5",
  "ed448":   "Ed448",
  "dni":     "0000-0000-000"
}`}</pre>
    <p className="hlp-mini-foot"><span className="hlp-ok"><I d={P.check} size={11} /></span>Firma híbrida verificada · sin contraseñas</p>
  </div>;
}
function ToolsCard() {
  const tools = [['Ubuntu', P.term], ['Cloudroom', P.cloud], ['Mailflare', P.mail], ['Sherlock', P.search], ['Constancias', P.seal], ['Servidores', P.server]];
  return <div className="hlp-mini hlp-mini--tools" aria-hidden="true">
    <p className="hlp-mini-head"><b>Toolbook</b><small>tus herramientas, en una cuenta</small></p>
    <div className="hlp-tool-grid">{tools.map(([t, d]) => <span key={t}><I d={d} size={18} />{t}</span>)}</div>
  </div>;
}
function SearchCard() {
  return <div className="hlp-mini hlp-mini--search" aria-hidden="true">
    <p className="hlp-mini-query"><I d={P.search} size={14} />página que finge ser un banco</p>
    <p className="hlp-mini-words"><span>suplantación</span><span>clave</span><span>tarjeta</span><span>banco</span></p>
    <p className="hlp-mini-answer"><I d={P.spark} size={13} />La denuncia describe una página que imita el acceso de un banco <em>1</em></p>
    <p className="hlp-mini-foot">Modelos locales · nada sale del servidor</p>
  </div>;
}

// ---------------------------------------------------------------- the page

const FEATURES = [
  { id: 'toolbook', title: 'Toolbook', text: 'Todas tus herramientas en una sola cuenta, listas en el navegador.', mini: ToolsCard },
  { id: 'desplegar', title: 'Despliegue', text: 'Lanza la plataforma de cada cuenta con un clic, con https.', mini: DeployCard },
  { id: 'identidad', title: 'Identidad xu.dni', text: 'Cuentas sin contraseña con firma poscuántica.', mini: KeyCard },
];
const MORE = [
  ['Ubuntu Server', 'Una máquina Ubuntu real desde el navegador', P.term], ['Mailflare', 'Correo @hashcodcodespace.dev para cada usuario', P.mail], ['Sherlock', 'Busca un nombre de usuario en cientos de sitios', P.search],
  ['Cloud Services', 'Almacenamiento y funciones en la nube', P.cloud], ['Servidores', 'Publica tu equipo con una dirección https', P.server], ['Búsqueda con IA', 'Encuentra cualquier solicitud por lo que dice', P.spark],
];
const INTEGRATIONS = ['Ubuntu', 'Dokploy', 'Mailflare', 'Sherlock', 'OpenTimestamps', 'ML-DSA-87', 'Ed448', 'RFC 3161'];
const PIXELS = [3, 7, 8, 12, 15, 21, 22, 26, 31, 33, 38, 41, 44, 47, 52, 55, 58, 63, 66, 69];

export default function Landing({ onDone }) {
  const [data, setData] = useState(null);
  const [scrolled, setScrolled] = useState(false);
  const page = useRef(null);
  useEffect(() => {
    let live = true;
    fetch('/api/public/overview', { credentials: 'same-origin' }).then(r => (r.ok ? r.json() : null)).then(d => { if (live && d?.ok) setData(d); }).catch(() => {});
    return () => { live = false; };
  }, []);
  useEffect(() => {
    const prev = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';   // the page behind does not scroll while this one is open
    document.documentElement.classList.add('hlp-open');   // …nor shows its floating buttons through this one (landing.css)
    const done = () => onDone?.();
    window.addEventListener('hashcod:landing-done', done);
    page.current?.focus({ preventScroll: true });
    return () => { document.documentElement.style.overflow = prev; document.documentElement.classList.remove('hlp-open'); window.removeEventListener('hashcod:landing-done', done); };
  }, [onDone]);

  const figures = useMemo(() => {
    if (!data) return [];
    return [
      ['constancias', data.constancias, 'constancias emitidas', 'cada una firmada, sellada en el tiempo y verificable por cualquiera'],
      ['ia', data.constanciasAi, 'con procedencia de IA', 'obras declaradas como asistidas o generadas por IA'],
      ['bitcoin', data.constanciasBitcoin, 'confirmadas en Bitcoin', 'anclaje público con OpenTimestamps'],
      ['cuentas', data.accounts, 'cuentas creadas', data.accountsNew30 != null ? `${nf.format(data.accountsNew30)} en los últimos 30 días` : 'personas y equipos en la plataforma'],
      ['servidores', data.servers, 'servidores conectados', data.serversOnline != null ? `${nf.format(data.serversOnline)} en línea ahora` : 'equipos publicados con https'],
      ['plataformas', data.platforms, 'plataformas lanzadas', 'desplegadas para cuentas DNI'],
    ].filter(f => f[1] !== null && f[1] !== undefined);
  }, [data]);
  const ribbon = data?.activity?.length
    ? data.activity.map(a => ({ key: a.number, text: <><b>{a.number}</b> · {a.kind}{a.ai ? ' · con IA' : ''}</>, when: ago(a.at) }))
    : MORE.map(([t, s]) => ({ key: t, text: <><b>{t}</b> · {s.toLowerCase()}</>, when: '' }));

  return <div className="hlp" ref={page} tabIndex={-1} role="region" aria-label="Hashcod Codespace" onScroll={e => setScrolled(e.currentTarget.scrollTop > 8)}>
    <header className="hlp-nav" data-scrolled={scrolled}>
      <div className="hlp-wrap hlp-nav-in">
        <a className="hlp-brand" href="/" aria-label="Hashcod Codespace, inicio" onClick={e => { e.preventDefault(); page.current?.scrollTo({ top: 0, behavior: 'smooth' }); }}><HashcodLogo className="hlp-logo" /></a>
        <nav className="hlp-links" aria-label="Secciones">
          <a href="#hlp-plataforma">Plataforma</a><a href="#hlp-herramientas">Herramientas</a><a href="/constancias">Constancias</a><a href="#hlp-cifras">En cifras</a>
        </nav>
        <div className="hlp-nav-cta">
          <button type="button" className="hlp-btn hlp-btn--ghost" onClick={() => go('login')}>Iniciar sesión</button>
          <button type="button" className="hlp-btn hlp-btn--dark" onClick={() => go('signup')}>Crear cuenta</button>
        </div>
      </div>
    </header>

    <main>
      <section className="hlp-hero">
        <div className="hlp-wrap hlp-hero-in">
          <p className="hlp-eyebrow"><span className="hlp-pulse" aria-hidden="true" />Hashcod Codespace · PSOT</p>
          <h1>Lo que creas con IA,<br />probado y en línea</h1>
          <p className="hlp-lead">Tu espacio de trabajo en la nube: crea, registra tu autoría con una constancia verificable y lanza tu plataforma. Todo en una cuenta que se abre con tu xu.dni.</p>
          <div className="hlp-hero-cta">
            <button type="button" className="hlp-btn hlp-btn--dark hlp-btn--lg" onClick={() => go('signup')}>Crear cuenta gratis<I d={P.arrow} /></button>
            <button type="button" className="hlp-btn hlp-btn--lg" onClick={() => go('login')}><I d={P.key} />Entrar con mi xu.dni</button>
          </div>
          <p className="hlp-hero-note">Prueba gratuita al crearla · sin contraseña · sin tarjeta</p>
        </div>
        <div className="hlp-stage">
          <Panda className="hlp-stage-panda" size={118} />
          <div className="hlp-rainbow" aria-hidden="true" />
          <div className="hlp-wrap"><ProductWindow /></div>
        </div>
      </section>

      <div className="hlp-ribbon" role="region" aria-label={data?.activity?.length ? 'Constancias públicas recientes' : 'En Hashcod Codespace'}>
        <span className="hlp-ribbon-label">{data?.activity?.length ? 'registrado en Hashcod' : 'en Hashcod Codespace'}</span>
        <div className="hlp-ribbon-track"><ul>{[...ribbon, ...ribbon].map((r, k) => <li key={r.key + k} aria-hidden={k >= ribbon.length ? 'true' : undefined}>{r.text}{r.when && <time>{r.when}</time>}</li>)}</ul></div>
      </div>

      <section className="hlp-section" id="hlp-plataforma" aria-labelledby="hlp-plat-title">
        <Reveal className="hlp-wrap"><h2 id="hlp-plat-title" className="hlp-h2">La plataforma Hashcod</h2><p className="hlp-sub">Crear, probar y lanzar dejan de ser tres sitios distintos.</p></Reveal>
        <div className="hlp-wrap hlp-frame hlp-duo">
          <Reveal className="hlp-panel">
            <div className="hlp-panel-art hlp-panel-art--steps" aria-hidden="true">
              <p className="hlp-mini-head"><b>Registrar una obra</b><small>constancia #1284 · ejemplo</small></p>
              {['Huella del archivo', 'Procedencia de IA declarada', 'Sello de tiempo', 'Firma poscuántica', 'Anclaje en Bitcoin'].map(t => <p key={t} className="hlp-mini-row"><span className="hlp-ok hlp-ok--line"><I d={P.check} size={11} /></span><b>{t}</b><em className="hlp-ready">Listo</em></p>)}
            </div>
            <h3>Constancias de autoría</h3>
            <p>Registra código, modelos, prompts, datasets o agentes. Cualquiera puede verificar la constancia con su número o su QR, sin cuenta.</p>
          </Reveal>
          <Reveal className="hlp-panel">
            <div className="hlp-panel-art" aria-hidden="true"><SearchCard /></div>
            <h3>IA que trabaja dentro de la plataforma</h3>
            <p>Búsqueda con modelos locales, agentes de código y herramientas de IA en el mismo espacio. Tus datos no salen del servidor para buscarlos.</p>
          </Reveal>
        </div>
      </section>

      <section className="hlp-section hlp-section--tint" id="hlp-herramientas" aria-labelledby="hlp-more-title">
        <Reveal className="hlp-wrap"><h2 id="hlp-more-title" className="hlp-h2">Más formas de usar Hashcod</h2></Reveal>
        <div className="hlp-wrap hlp-frame hlp-trio">
          {FEATURES.map(({ id, title, text, mini: Mini }) => <Reveal key={id} className="hlp-feature">
            <div className="hlp-feature-art"><Mini /></div>
            <h3>{title}</h3><p>{text}</p>
          </Reveal>)}
        </div>
        <div className="hlp-wrap hlp-tiles">
          {MORE.map(([t, s, d]) => <Reveal key={t} className="hlp-tile">
            <span className="hlp-tile-icon"><I d={d} size={18} /></span><h3>{t}</h3><p>{s}</p>
            <button type="button" className="hlp-btn hlp-btn--sm" onClick={() => go('signup')}>Probar {t}</button>
          </Reveal>)}
        </div>
      </section>

      <section className="hlp-section" id="hlp-cifras" aria-labelledby="hlp-num-title">
        <h2 id="hlp-num-title" className="hlp-sr">Hashcod en cifras</h2>
        <div className="hlp-wrap hlp-frame hlp-proof">
          <Reveal className="hlp-quote">
            <span className="hlp-quote-mark" aria-hidden="true">“</span>
            <blockquote>Lo que se crea con IA necesita algo más que un archivo: necesita prueba de quién, cuándo y cómo. Hashcod la deja firmada, sellada y verificable por cualquiera.</blockquote>
            <p className="hlp-quote-by"><HashcodLogo className="hlp-quote-logo" /><span>Propósito de la plataforma</span></p>
          </Reveal>
          <div className="hlp-figures" aria-live="polite">
            {!data && [0, 1, 2, 3].map(k => <div key={k} className="hlp-figure hlp-figure--skeleton" aria-hidden="true"><b /><span /></div>)}
            {figures.map(([id, value, label, note]) => <Reveal key={id} className="hlp-figure" data-figure={id}><b>{nf.format(value)}</b><span>{label}</span><small>{note}</small></Reveal>)}
            {data && <p className="hlp-figures-note">Datos en vivo de la plataforma · actualizados {new Date(data.generatedAt * 1000).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}</p>}
          </div>
        </div>
        <div className="hlp-wrap hlp-integrations" aria-label="Integrado con">
          <span>Integrado con</span>{INTEGRATIONS.map(n => <b key={n}>{n}</b>)}
        </div>
      </section>

      <section className="hlp-section hlp-pixels-section" aria-labelledby="hlp-build-title">
        <div className="hlp-wrap hlp-frame hlp-pixels-wrap">
          <div className="hlp-pixels" aria-hidden="true">{Array.from({ length: 72 }, (_, k) => <i key={k} data-c={PIXELS.includes(k) ? (k % 3) : undefined} style={{ animationDelay: `${(k % 9) * 120}ms` }} />)}<Panda className="hlp-pixels-panda" size={96} /></div>
          <Reveal className="hlp-build">
            <h2 id="hlp-build-title">Lo que construyas, regístralo y lánzalo en Hashcod</h2>
            <button type="button" className="hlp-btn hlp-btn--dark hlp-btn--lg" onClick={() => go('signup')}>Empezar ahora<I d={P.arrow} /></button>
          </Reveal>
        </div>
      </section>

      <section className="hlp-section hlp-join" aria-labelledby="hlp-join-title">
        <div className="hlp-wrap hlp-frame hlp-join-in">
          <Reveal>
            <p className="hlp-mono">HECHO CON HASHCOD <span className="hlp-cursor" aria-hidden="true" /></p>
            <h2 id="hlp-join-title">Únete a quienes crean con prueba</h2>
          </Reveal>
          <Reveal className="hlp-join-side">
            <p>Crea tu cuenta con un toque: recibirás tu xu.dni, una llave poscuántica única que solo tú tienes. Con ella entras desde cualquier equipo.</p>
            <div className="hlp-hero-cta">
              <button type="button" className="hlp-btn hlp-btn--dark" onClick={() => go('signup')}>Crear cuenta</button>
              <button type="button" className="hlp-btn" onClick={() => go('login')}>Ya tengo mi xu.dni</button>
            </div>
          </Reveal>
        </div>
      </section>
    </main>

    <footer className="hlp-foot">
      <div className="hlp-wrap hlp-foot-cols">
        <div className="hlp-foot-brand"><HashcodLogo className="hlp-foot-logo" /><p>Espacio de trabajo con IA y registro de autoría verificable.</p></div>
        <nav aria-label="Plataforma"><h3>Plataforma</h3><button type="button" onClick={() => go('signup')}>Toolbook</button><button type="button" onClick={() => go('signup')}>Servidores</button><button type="button" onClick={() => go('signup')}>Despliegue</button><button type="button" onClick={() => go('signup')}>Búsqueda con IA</button></nav>
        <nav aria-label="Herramientas"><h3>Herramientas</h3>{['Ubuntu Server', 'Cloudroom', 'Mailflare', 'Sherlock', 'Cloud Services'].map(t => <button key={t} type="button" onClick={() => go('signup')}>{t}</button>)}</nav>
        <nav aria-label="Constancias"><h3>Constancias</h3><a href="/constancias">Qué es una constancia</a><a href="/verificar-manifiesto">Comprobar un archivo</a><a href="/denunciar">Denunciar un servidor</a></nav>
        <nav aria-label="Cuenta"><h3>Cuenta</h3><button type="button" onClick={() => go('signup')}>Crear cuenta</button><button type="button" onClick={() => go('login')}>Iniciar sesión</button><a href="/privacy">Política de uso y privacidad</a></nav>
      </div>
      <div className="hlp-wrap hlp-foot-bar">
        <span>© {new Date().getFullYear()} Hashcod Codespace · PSOT</span>
        <span>Implementando un SGSI basado en ISO/IEC 27001:2022</span>
        <a href="/privacy">Privacidad</a>
      </div>
    </footer>
  </div>;
}

/** Mounts the first page for visitors (not signed in, not yet past it in this tab). */
export function LandingRoot() {
  const [show, setShow] = useState(() => { try { return sessionStorage.getItem(DISMISSED_KEY) !== '1' && !/^#(entrar|crear-cuenta)$/.test(window.location.hash); } catch (_) { return true; } });
  const [visitor, setVisitor] = useState(null);
  useEffect(() => {
    if (!show) return undefined;
    let live = true;
    fetch('/api/platform-auth?action=session', { credentials: 'same-origin', cache: 'no-store' }).then(r => r.json()).then(d => {
      if (live) setVisitor(!!(d?.ok && d.required && !d.signedIn && !(d.guest?.active)));
    }).catch(() => { if (live) setVisitor(false); });
    return () => { live = false; };
  }, [show]);
  if (!show || !visitor) return null;
  return <Landing onDone={() => setShow(false)} />;
}
