import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from './animate-ui/accordion-radix';
import { Progress } from './animate-ui/progress-radix';
import ManualIcon from './ManualIcon';
import './manual-tool.css';

// Manual de la plataforma + tour guiado. The manual dialog (chapters, PDF download) follows the .htk-shell tool shells; the
// tour spotlights each real area of the page and explains it in a step card. Patterns adapted from Spectrum UI's Tour
// (spotlight + anchored step card with progress), Animate UI (accordion, progress — already vendored in ./animate-ui) and
// Beautiful UI's card/CTA layout, on the platform tokens; Spanish copy; reduced motion and keyboard (← → Enter Esc) respected.

const PDF_URL = '/manual.pdf';
const DONE_KEY = 'hashcod-manual-tour-v1';

const byText = (selector, text) => [...document.querySelectorAll(selector)].filter(n => n.textContent.trim().startsWith(text) && n.getBoundingClientRect().width > 0)
  .sort((a, b) => a.getBoundingClientRect().width - b.getBoundingClientRect().width)[0] || null;
const q = selector => () => document.querySelector(selector);
const parentOf = (selector, levels = 1) => () => { let n = document.querySelector(selector); for (let i = 0; n && i < levels; i++) n = n.parentElement; return n; };

/** The tour: every step points at a real element of the page (skipped when it is not on screen). */
export const TOUR_STEPS = [
  { id: 'welcome', title: 'Bienvenido a Hashcod Codespace', text: 'Te enseño cada parte de la plataforma en unos 3 minutos. Usa las flechas del teclado o los botones; puedes salir cuando quieras con Esc.' },
  { id: 'island', find: q('[aria-label="Abrir Hashcod Codespace"]'), title: 'La barra Hashcod Codespace', text: 'Arriba del todo. Pulsándola se abre un panel con Música (tu banda sonora local), Enfoque, Notas, Utilidades y Ajustes.', open: true },
  { id: 'command', find: q('#d5CenterEmptyStateAction'), title: 'Hashcod Command', text: 'La terminal propia de la plataforma: escribe comandos como «hashcod ayuda» para abrir herramientas o consultar datos, y guarda bloques de código en tu espacio de trabajo.', open: true },
  { id: 'tokenization', find: q('#d5ExpandingAction1'), title: 'Tokenización, Ubicación y Roles', text: '«Tokenización» envía uno de tus archivos para que el administrador lo tokenice. A su lado están la Ubicación en tiempo real y el Editor de roles y skills para la IA.', open: true },
  { id: 'pages', find: parentOf('[aria-label="Página 1"]'), title: 'La barra de acciones', text: 'Anterior · 1 · 2 · 3 · Siguiente: cada página muestra otro grupo de botones rápidos a la derecha.' },
  { id: 'quick', find: q('#d5FileVaultTrigger'), title: 'Tus archivos (Files)', text: 'El almacén de tus archivos de trabajo. Arrastra archivos aquí; luego aparecen en el panel Files y los usan las herramientas.', open: true },
  { id: 'pdf', find: q('#d5PdfExtractTrigger'), title: 'Analizar PDF', text: 'Saca el texto, las tablas y la estructura de un PDF (Markdown, JSON, HTML o texto) y publícalo en Files.', open: true },
  { id: 'manual', find: q('#d5ManualTrigger'), title: 'Este manual', text: 'Aquí vuelves siempre: el manual completo, este tour y el PDF para descargar.' },
  { id: 'forms', find: q('#d5FormsTrigger'), title: 'Formularios PSOT', text: '100 formularios PDF rellenables por categorías (identidad, autoría, licencias, privacidad…). Elige uno y pulsa «Descargar PDF».', open: true },
  { id: 'seal', find: q('#d5SealTrigger'), title: 'Constancias de autoría', text: '«Mis constancias»: los certificados firmados y con sello de tiempo de tus obras. Desde aquí los descargas, los compartes, solicitas nuevos y publicas tu proyecto en su propia dirección https.', open: true },
  { id: 'cloudroom', find: q('#d5CloudroomTrigger'), title: 'Cloudroom: sala de agentes', text: 'Varios agentes de IA (Claude Code, Codex, Pi, OpenCode…) trabajando juntos en la misma carpeta, conectados a tu core de Cloudroom por su API. Todo lo que crean se guarda en Files.', open: true },
  { id: 'jupyter', find: q('#d5JupyterTrigger'), title: 'Jupyter', text: 'Cuadernos de Python en tu navegador (JupyterLab con Pyodide). El código se ejecuta en tu equipo, no en el servidor; también en hashcodcodespace.dev/jupyter.' },
  { id: 'ubuntu', find: q('#d5UbuntuTrigger'), title: 'Ubuntu Server', text: 'Una máquina virtual real de Ubuntu Server 24.04 LTS que corre en tu propio equipo con Multipass. La abres aquí a través de la terminal local de Hashcod, solo con tu permiso.' },
  { id: 'mailflare', find: q('#d5MailflareTrigger'), title: 'Correo (Mailflare)', text: 'El correo de la plataforma: las direcciones @hashcodcodespace.dev llegan a Mailflare. Aquí ves tu dirección y abres tu bandeja.' },
  { id: 'sherlock', find: q('#d5SherlockTrigger'), title: 'Sherlock', text: 'Escribe un nombre de usuario y Sherlock revisa más de 400 redes sociales para ver dónde existe. Los resultados se pueden guardar en Files.' },
  { id: 'cloud-services', find: q('#d5CloudServicesTrigger'), title: 'Hashcod Cloud Services', text: 'Tu entorno privado de desarrollo con servicios emulados compatibles con AWS, Azure y Google Cloud (consola Floci). Lo activa el administrador para tu cuenta.' },
  { id: 'files', find: q('#d5FilesExplorer'), title: 'El panel Files', text: 'La lista de tus archivos. Pulsa uno para verlo: se abre con su propio código de acceso.' },
  { id: 'plans', find: () => byText('button', 'Ver planes de Premium+'), title: 'Tu plan', text: 'Planes y estado de tu suscripción. Premium+ desbloquea Hashcod Cloud, los proyectos alojados, más servidores y más.' },
  { id: 'toolbook', find: q('.tdk-stage'), title: 'El Gitbook', text: 'Tu tooldock: agrega repositorios de GitHub con + y bloques de código con </>; arrástralos para ordenarlos. El botón Herramientas abre las 19 herramientas de la plataforma.' },
  { id: 'send', find: q('[data-testid="tooldock-tools"]'), title: 'Enviar archivos', text: 'En Herramientas, en la barra del Gitbook. Pasa archivos de un dispositivo a otro con un código como K7Q-4MP. Los paquetes duran 24 horas.', open: true },
  { id: 'servers', find: q('[data-testid="tooldock-tools"]'), title: 'Mis servidores', text: 'También en Herramientas. Conecta un equipo tuyo y publícalo en https://s<número>.hashcodcodespace.dev sin abrir puertos.', open: true },
  { id: 'cloud', find: q('#hashcodCloudLauncher'), title: 'Hashcod Cloud', text: 'La nube permanente: lo que subes aquí no se borra nunca (hasta 500 MB por archivo, con Premium+).', open: true },
  { id: 'pointer', find: parentOf('[aria-label="Clic en el puntero"]'), title: 'Puntero sin ratón', text: 'Mueve un puntero por la página con estas flechas. F2 activa el ratón.' },
  { id: 'ai', find: () => byText('button, a, div', 'Control IA'), title: 'Control IA', text: 'El asistente de IA de la plataforma y sus permisos. Pausa o reanuda la conexión cuando quieras (Ctrl + Alt + P).' },
  { id: 'done', title: '¡Ya conoces la plataforma!', text: 'Si quieres el detalle de cada área y guías paso a paso, abre el manual o descárgalo en PDF.', final: true },
];

/** The manual's chapters (a short version of the PDF), each with the tour step that shows it on the page. */
const CHAPTERS = [
  { id: 'start', title: 'Empezar', step: 'welcome', body: <>
    <p>Entra en <b>https://hashcodcodespace.dev</b> con tu cuenta y acepta los términos la primera vez. Debajo de «Ver planes de Premium+» verás el estado de tu plan.</p>
    <p>La plataforma no funciona con VPN, proxy o Tor: desactívalos si ves el aviso.</p></> },
  { id: 'home', title: 'La pantalla principal', step: 'island', body: <>
    <p>Arriba, la barra <b>Hashcod Codespace</b>. Debajo, <b>Hashcod Command</b>, la <b>barra de acciones</b> (páginas 1, 2 y 3), el panel <b>Files</b> y el <b>Gitbook</b>. A la derecha, el panda, el puntero y Hashcod Cloud; abajo, <b>Control IA</b>.</p></> },
  { id: 'files', title: 'Archivos', step: 'quick', body: <>
    <ul><li><b>Files</b>: tus archivos de trabajo.</li><li><b>Hashcod Cloud</b>: guardar para siempre (Premium+).</li><li><b>Enviar archivos</b>: de un dispositivo a otro con un código, durante 24 horas.</li></ul></> },
  { id: 'toolbook', title: 'El Gitbook', step: 'toolbook', body: <>
    <p>19 herramientas que se abren en una ventana o a pantalla completa (con una <b>×</b> para volver). Varias trabajan solo en tu navegador: Hashcod Bash, OpenCode, Escáner OCR, Hashcod Craft, drawDB y el Empaquetador.</p></> },
  { id: 'seal', title: 'Constancias de autoría', step: 'seal', body: <>
    <ol><li>Abre <b>Constancias de activos</b> › «Solicitar una constancia».</li><li>Arrastra tu obra: solo se envía su huella SHA-512, el archivo no se sube.</li><li>Completa los datos y el uso de IA y envía.</li><li>Cuando el administrador la emita, aparecerá como <b>Aprobada</b>, con PDF, .cod, JSON-LD, manifiesto y enlace de verificación.</li></ol></> },
  { id: 'project', title: 'Publicar tu proyecto', step: 'seal', body: <>
    <ol><li>En Mis constancias pulsa <b>«Publicar como proyecto»</b>.</li><li>Elige la dirección (<i>tu-nombre</i>.p.hashcodcodespace.dev) y crea el proyecto.</li><li>Elige los mismos archivos que registraste: solo se aceptan los que coinciden.</li><li>Pulsa <b>Publicar</b> y luego <b>«Ver proyecto ↗»</b>.</li></ol></> },
  { id: 'servers', title: 'Mis servidores', step: 'servers', body: <>
    <p>Gitbook › Herramientas › Mis servidores › «Conectar un equipo»: ejecuta el comando en tu equipo, elige el puerto y la visibilidad, y ábrelo en su dirección https.</p></> },
  { id: 'verify', title: 'Verificar una constancia', body: <>
    <p>Cualquiera puede comprobar una constancia en <b>/verify/HC-…</b>: estado, firma, sello de tiempo y libro, y arrastrar el archivo para ver si coincide. También existen <b>/verificar-lote</b>, <b>/verificar-manifiesto</b>, <b>/transparencia</b> e <b>/integraciones</b>.</p></> },
  { id: 'help', title: 'Ayuda', body: <>
    <p>Escribe a <b>ceo@hashcodcodespace.dev</b>. Para denunciar contenido dañino usa <b>/denunciar</b>.</p></> },
];

function ManualDialog({ onClose, onTour }) {
  const reduce = useReducedMotion();
  const dialog = useRef(null);
  const [open, setOpen] = useState('');
  useEffect(() => {
    const previous = document.body.style.overflow; document.body.style.overflow = 'hidden';
    const onKey = event => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    dialog.current?.querySelector('[data-autofocus]')?.focus();
    return () => { document.body.style.overflow = previous; window.removeEventListener('keydown', onKey); };
  }, [onClose]);
  const done = (() => { try { return localStorage.getItem(DONE_KEY) === '1'; } catch { return false; } })();
  return createPortal(<div className="htk-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <motion.section ref={dialog} className="htk-shell htk-shell--wide hmn" role="dialog" aria-modal="true" aria-labelledby="hmn-title"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: .985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: reduce ? 0 : .2 }}>
      <header className="htk-header">
        <div className="htk-title-group"><span className="htk-mark"><ManualIcon /></span>
          <div><span className="htk-eyebrow">Hashcod · Manual</span><h2 id="hmn-title">Manual de la plataforma</h2></div></div>
        <button className="htk-icon-button" type="button" aria-label="Cerrar" onClick={onClose}>×</button>
      </header>
      <div className="hmn-body">
        <div className="hmn-hero">
          <div className="hmn-hero-text">
            <b>Recorre la plataforma conmigo</b>
            <p>Un tour de {TOUR_STEPS.length} pasos que señala cada área de la pantalla y te dice para qué sirve.{done ? ' Ya lo hiciste: puedes repetirlo.' : ''}</p>
          </div>
          <div className="hmn-hero-actions">
            <button type="button" className="htk-button htk-button--primary" data-autofocus onClick={() => onTour(0)}>{done ? 'Repetir el tour' : 'Hacer el tour'}</button>
            <a className="htk-button" href={PDF_URL} target="_blank" rel="noopener">Manual en PDF ↗</a>
          </div>
        </div>
        <h3 className="hmn-h">Capítulos</h3>
        <Accordion type="single" collapsible value={open} onValueChange={setOpen} className="hmn-chapters">
          {CHAPTERS.map((c, i) => <AccordionItem key={c.id} value={c.id} className="hmn-chapter">
            <AccordionTrigger className="hmn-chapter-trigger"><span className="hmn-chapter-num">{i + 1}</span>{c.title}</AccordionTrigger>
            <AccordionContent keepRendered={false}>
              <div className="hmn-chapter-body">{c.body}
                {c.step && <button type="button" className="htk-button hmn-show" onClick={() => onTour(TOUR_STEPS.findIndex(s => s.id === c.step))}>Mostrármelo en la plataforma</button>}
              </div>
            </AccordionContent>
          </AccordionItem>)}
        </Accordion>
      </div>
      <footer className="htk-footer"><span className="htk-muted">El manual completo (48 páginas, con imágenes de cada área) está en PDF.</span></footer>
    </motion.section>
  </div>, document.body);
}

const PAD = 8;
function Tour({ start = 0, onExit, onManual }) {
  const reduce = useReducedMotion();
  const [index, setIndex] = useState(start);
  const [rect, setRect] = useState(null);
  const [card, setCard] = useState({ w: 360, h: 220 });
  const [view, setView] = useState({ w: window.innerWidth, h: window.innerHeight });
  const direction = useRef(1), cardRef = useRef(null), target = useRef(null);
  const step = TOUR_STEPS[index];
  const total = TOUR_STEPS.length;

  const go = useCallback(next => {
    if (next < 0 || next >= total) return;
    direction.current = next >= index ? 1 : -1;
    setIndex(next);
  }, [index, total]);
  const markDone = () => { try { localStorage.setItem(DONE_KEY, '1'); } catch { /* private mode or blocked storage */ } };
  const finish = useCallback(() => { markDone(); onExit(); }, [onExit]);

  // find the step's element (skip steps whose area is not on this page), bring it into view and follow it
  useLayoutEffect(() => {
    const el = step.find ? step.find() : null;
    if (step.find && !el) {
      const next = index + direction.current;
      if (next >= 0 && next < total) setIndex(next); else setRect(null);
      return undefined;
    }
    target.current = el;
    if (!el) { setRect(null); return undefined; }
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const r = el.getBoundingClientRect();
        setRect({ top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 });
        setView({ w: window.innerWidth, h: window.innerHeight });
      });
    };
    measure();
    const settle = setTimeout(measure, reduce ? 0 : 420);
    window.addEventListener('scroll', measure, true); window.addEventListener('resize', measure);
    return () => { clearTimeout(settle); cancelAnimationFrame(frame); window.removeEventListener('scroll', measure, true); window.removeEventListener('resize', measure); };
  }, [index, step, total, reduce]);

  useLayoutEffect(() => { if (cardRef.current) { const r = cardRef.current.getBoundingClientRect(); if (Math.abs(r.height - card.h) > 2 || Math.abs(r.width - card.w) > 2) setCard({ w: r.width, h: r.height }); } });
  useEffect(() => { cardRef.current?.querySelector('[data-primary]')?.focus({ preventScroll: true }); }, [index]);
  useEffect(() => {
    const onKey = event => {
      if (event.key === 'Escape') { event.preventDefault(); finish(); }
      else if (event.key === 'ArrowRight') { event.preventDefault(); step.final ? finish() : go(index + 1); }
      else if (event.key === 'ArrowLeft') { event.preventDefault(); go(index - 1); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [go, index, step, finish]);

  // where the card goes: below the area, else above, else centred; always inside the screen
  const gap = 14, margin = 12;
  let top, left;
  if (rect) {
    const clampTop = t => Math.min(Math.max(margin, t), view.h - card.h - margin);
    left = Math.min(Math.max(margin, rect.left + rect.width / 2 - card.w / 2), view.w - card.w - margin);
    if (rect.top + rect.height + gap + card.h < view.h - margin) top = rect.top + rect.height + gap;              // below
    else if (rect.top - gap - card.h > margin) top = rect.top - gap - card.h;                                     // above
    else if (rect.left + rect.width + gap + card.w < view.w - margin) { left = rect.left + rect.width + gap; top = clampTop(rect.top + rect.height / 2 - card.h / 2); }   // right of a tall area
    else if (rect.left - gap - card.w > margin) { left = rect.left - gap - card.w; top = clampTop(rect.top + rect.height / 2 - card.h / 2); }                          // left of it
    else top = Math.max(margin, view.h - card.h - margin);                                                        // phone: bottom of the screen
  } else { left = (view.w - card.w) / 2; top = Math.max(margin, (view.h - card.h) / 2); }
  const spring = reduce ? { duration: 0 } : { type: 'spring', stiffness: 260, damping: 30 };
  const openTarget = () => { const el = target.current; finish(); setTimeout(() => el?.click(), 0); };
  const pct = Math.round(((index + 1) / total) * 100);

  return createPortal(<div className="hmt" role="presentation">
    <div className="hmt-blocker" onMouseDown={event => event.preventDefault()} />
    {rect
      ? <motion.div className="hmt-spot" aria-hidden="true" initial={false} animate={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }} transition={spring} />
      : <motion.div className="hmt-dim" aria-hidden="true" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: reduce ? 0 : .2 }} />}
    <motion.section ref={cardRef} className="hmt-card" role="dialog" aria-modal="true" aria-labelledby="hmt-title" aria-describedby="hmt-text"
      initial={false} animate={{ top, left }} transition={spring} style={{ top, left }}>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={step.id} initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={reduce ? undefined : { opacity: 0, y: -4 }} transition={{ duration: reduce ? 0 : .16 }}>
          <div className="hmt-top"><span className="hmt-step" aria-live="polite">Paso {index + 1} de {total}</span>
            <button type="button" className="hmt-skip" onClick={finish}>{step.final ? 'Cerrar' : 'Salir del tour'}</button></div>
          <h2 id="hmt-title">{step.title}</h2>
          <p id="hmt-text">{step.text}</p>
        </motion.div>
      </AnimatePresence>
      <Progress className="hmt-progress" value={pct} aria-label="Avance del tour" />
      <div className="hmt-actions">
        <button type="button" className="htk-button" disabled={index === 0} onClick={() => go(index - 1)}>← Anterior</button>
        {step.open && rect && <button type="button" className="htk-button" onClick={openTarget}>Abrirla</button>}
        {step.final
          ? <><button type="button" className="htk-button" onClick={() => { markDone(); onManual(); }}>Ver el manual</button>
              <a className="htk-button htk-button--primary" data-primary href={PDF_URL} target="_blank" rel="noopener" onClick={finish}>Manual en PDF ↗</a></>
          : <button type="button" className="htk-button htk-button--primary" data-primary onClick={() => go(index + 1)}>{index === 0 ? 'Empezar' : 'Siguiente →'}</button>}
      </div>
      <p className="hmt-keys">← → para moverte · Esc para salir</p>
    </motion.section>
  </div>, document.body);
}

/** The «Manual» button's tool: the manual dialog, or the guided tour of the page. */
export default function ManualTool({ onClose, startTour = false }) {
  const [mode, setMode] = useState(startTour ? { tour: 0 } : { manual: true });
  if (mode.tour !== undefined) return <Tour start={mode.tour} onExit={onClose} onManual={() => setMode({ manual: true })} />;
  return <ManualDialog onClose={onClose} onTour={i => setMode({ tour: Math.max(0, i) })} />;
}
