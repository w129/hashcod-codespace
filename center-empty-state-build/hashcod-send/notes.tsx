import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Highlight } from '../animate-ui/highlight';
import { Markdown } from '../control-ui/markdown.tsx';
import { NoteIcon } from './icons.tsx';
import { API } from './upload.js';
import './notes.css';

// Package notes for Hashcod Send. The sender adds or edits the note at any time after (or during) the
// upload; the receiver reads it. Notes are Markdown, rendered with the platform's Control UI Markdown
// (Streamdown: raw HTML dropped, only http/https/mailto links, external images blocked).
// Motion: Animate UI's Highlight drives the Escribir/Vista previa tab pill; the card itself is a motion
// spring (Animate UI is built on motion); the save button morphs saving → saved like Watermelon UI's
// copy-confirm, and the inline "Guardado" toast follows Watermelon UI's inline-toast.
export const NOTE_MAX = 4000;
const SEEN_KEY = 'hashcod-send-note-seen-v1';

export function relativeTime(seconds, now = Date.now()) {
  if (!seconds) return '';
  const diff = Math.max(0, Math.round(now / 1000 - seconds));
  if (diff < 45) return 'hace un momento';
  if (diff < 3600) return `hace ${Math.round(diff / 60)} min`;
  if (diff < 86400) return `hace ${Math.round(diff / 3600)} h`;
  return `hace ${Math.round(diff / 86400)} d`;
}

export function noteSeen(code) {
  try { return Number(JSON.parse(localStorage.getItem(SEEN_KEY) || '{}')[code]) || 0; } catch { return 0; }
}
export function markNoteSeen(code, revision) {
  try {
    const map = JSON.parse(localStorage.getItem(SEEN_KEY) || '{}');
    map[code] = revision;
    const keys = Object.keys(map);
    if (keys.length > 50) delete map[keys[0]];
    localStorage.setItem(SEEN_KEY, JSON.stringify(map));
  } catch { /* storage unavailable: the badge just shows again next time */ }
}

async function saveNote({ code, ownerToken, note, baseRevision }) {
  const response = await fetch(API, {
    method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: JSON.stringify({ action: 'note', code, ownerToken, note, baseRevision }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) throw Object.assign(new Error(data.error || 'No se pudo guardar la nota.'), { status: response.status, data });
  return data;
}

/** The note button on a package card: the supplied editar icon, a label and an optional "nueva" dot. */
export function NoteButton({ label, onClick, fresh = false, disabled = false }) {
  const reduce = useReducedMotion();
  return <button type="button" className="hsn-button" onClick={onClick} disabled={disabled} aria-label={fresh ? `${label} (nota nueva)` : label}>
    <NoteIcon />
    <span>{label}</span>
    <AnimatePresence>{fresh && <motion.span className="hsn-dot" aria-hidden="true"
      initial={reduce ? { opacity: 0 } : { scale: 0 }} animate={reduce ? { opacity: 1 } : { scale: [0, 1.35, 1] }} exit={{ opacity: 0, scale: 0 }} transition={{ duration: .35 }} />}</AnimatePresence>
  </button>;
}

/** Two-line preview of the note that opens the full note on click. */
export function NotePreview({ note, updatedAt, onOpen }) {
  const firstLines = note.replace(/[#>*_`~\-[\]()!]+/g, ' ').replace(/\s+/g, ' ').trim();
  return <button type="button" className="hsn-preview" onClick={onOpen} aria-label="Leer la nota del paquete">
    <span className="hsn-preview-icon" aria-hidden="true"><NoteIcon /></span>
    <span className="hsn-preview-body">
      <span className="hsn-preview-text">{firstLines}</span>
      {updatedAt > 0 && <span className="hsn-preview-meta">Nota actualizada {relativeTime(updatedAt)}</span>}
    </span>
  </button>;
}

function NoteSheet({ label, onClose, children, guard }: { label: string; onClose: () => void; children?: React.ReactNode; guard?: () => boolean }) {
  const reduce = useReducedMotion();
  const closeRef = useRef(null);
  // Latest callbacks in refs: the mount effect must not re-run (and steal focus) while the user types.
  const latest = useRef({ onClose, guard });
  latest.current = { onClose, guard };
  const requestClose = () => { if (!latest.current.guard?.()) latest.current.onClose(); };
  useEffect(() => {
    const opener = document.activeElement;
    closeRef.current?.focus({ preventScroll: true });
    const onKey = event => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      event.preventDefault();
      if (!latest.current.guard?.()) latest.current.onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(<div className="hsn-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) requestClose(); }}>
    <motion.section className="hsn-card" role="dialog" aria-modal="true" aria-label={label}
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 24, scale: .96, rotate: -1.2 }}
      animate={{ opacity: 1, y: 0, scale: 1, rotate: 0 }}
      transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 30, mass: .8 }}>
      <button ref={closeRef} type="button" className="hsn-close" onClick={requestClose} aria-label="Cerrar nota">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
      </button>
      {children}
    </motion.section>
  </div>, document.body);
}

const TOOLS = [
  { id: 'bold', label: 'Negrita', glyph: <strong>B</strong>, wrap: ['**', '**'], sample: 'texto' },
  { id: 'italic', label: 'Cursiva', glyph: <em>I</em>, wrap: ['_', '_'], sample: 'texto' },
  { id: 'heading', label: 'Título', glyph: 'H', line: '## ' },
  { id: 'list', label: 'Lista', glyph: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" /></svg>, line: '- ' },
  { id: 'task', label: 'Tarea', glyph: <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3" /><path d="m8.5 12 2.5 2.5 4.5-5" /></svg>, line: '- [ ] ' },
  { id: 'link', label: 'Enlace', glyph: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1" /></svg>, wrap: ['[', '](https://)'], sample: 'texto del enlace' },
  { id: 'code', label: 'Código', glyph: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 8-4 4 4 4M16 8l4 4-4 4" /></svg>, wrap: ['`', '`'], sample: 'código' },
];

function applyTool(textarea, tool, value, setValue) {
  const start = textarea.selectionStart, end = textarea.selectionEnd;
  let next, selStart, selEnd;
  if (tool.line) {
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    next = value.slice(0, lineStart) + tool.line + value.slice(lineStart);
    selStart = start + tool.line.length; selEnd = end + tool.line.length;
  } else {
    const picked = value.slice(start, end) || tool.sample;
    next = value.slice(0, start) + tool.wrap[0] + picked + tool.wrap[1] + value.slice(end);
    selStart = start + tool.wrap[0].length; selEnd = selStart + picked.length;
  }
  if (next.length > NOTE_MAX) return;
  setValue(next);
  requestAnimationFrame(() => { textarea.focus(); textarea.setSelectionRange(selStart, selEnd); });
}

// Plain count while there is room; past 60 % a ring fills up (amber in the last 200, red over).
function CounterRing({ used }) {
  const ratio = Math.min(1, used / NOTE_MAX);
  const left = NOTE_MAX - used;
  const r = 9, c = 2 * Math.PI * r;
  const tone = left < 0 ? 'over' : left <= 200 ? 'warn' : 'ok';
  return <span className="hsn-counter" data-tone={tone} title={`${used} de ${NOTE_MAX} caracteres`}>
    <AnimatePresence initial={false}>{ratio > .6 && <motion.svg viewBox="0 0 24 24" aria-hidden="true" initial={{ opacity: 0, scale: .6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: .6 }}>
      <circle cx="12" cy="12" r={r} className="hsn-counter-track" />
      <motion.circle cx="12" cy="12" r={r} className="hsn-counter-fill" strokeDasharray={c} initial={false} animate={{ strokeDashoffset: c * (1 - ratio) }} transition={{ type: 'spring', stiffness: 200, damping: 30 }} />
    </motion.svg>}</AnimatePresence>
    <span aria-live="polite">{left <= 200 ? (left < 0 ? `${-left} de más` : `quedan ${left}`) : `${used} / ${NOTE_MAX}`}</span>
  </span>;
}

/** Sender: add or edit the package note. */
export function NoteEditor({ entry, initialNote, initialRevision, onSaved, onClose }) {
  const [value, setValue] = useState(initialNote || '');
  const [baseRevision, setBaseRevision] = useState(initialRevision || 0);
  const [savedValue, setSavedValue] = useState(initialNote || '');
  const [tab, setTab] = useState('write');
  const [state, setState] = useState({ status: 'idle', error: '', stale: null }); // idle | saving | saved | error
  const [confirmLeave, setConfirmLeave] = useState(false);
  const textareaRef = useRef(null);
  const reduce = useReducedMotion();
  const dirty = value !== savedValue;

  useEffect(() => { textareaRef.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    if (state.status !== 'saved') return undefined;
    const t = setTimeout(() => setState(s => (s.status === 'saved' ? { ...s, status: 'idle' } : s)), 1800);
    return () => clearTimeout(t);
  }, [state.status]);

  const guard = useCallback(() => {
    if (!dirty) return false;
    setConfirmLeave(true);
    return true;
  }, [dirty]);

  async function save() {
    if (state.status === 'saving' || value.length > NOTE_MAX) return;
    setState({ status: 'saving', error: '', stale: null });
    try {
      const data = await saveNote({ code: entry.code, ownerToken: entry.ownerToken, note: value, baseRevision });
      setBaseRevision(data.noteRevision);
      setSavedValue(data.note);
      setValue(data.note);
      setConfirmLeave(false);
      setState({ status: 'saved', error: '', stale: null });
      onSaved?.(data);
    } catch (error) {
      const stale = error.status === 409 ? error.data : null;
      setState({ status: 'error', error: error.message, stale });
    }
  }

  function applyCurrent() {
    const { note, noteRevision } = state.stale;
    setValue(note); setSavedValue(note); setBaseRevision(noteRevision);
    setState({ status: 'idle', error: '', stale: null });
    onSaved?.({ note, noteRevision, noteUpdatedAt: Math.floor(Date.now() / 1000) });
  }

  const onKeyDown = event => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') { event.preventDefault(); save(); }
    if ((event.metaKey || event.ctrlKey) && (event.key === 'b' || event.key === 'i')) {
      event.preventDefault();
      applyTool(event.currentTarget, TOOLS.find(t => t.id === (event.key === 'b' ? 'bold' : 'italic')), value, setValue);
    }
  };

  return <NoteSheet label={baseRevision ? 'Editar la nota del paquete' : 'Agregar una nota al paquete'} onClose={onClose} guard={guard}>
    <header className="hsn-head">
      <span className="hsn-mark" aria-hidden="true"><NoteIcon /></span>
      <div>
        <h2 className="hsn-title">{savedValue ? 'Nota del paquete' : 'Agregar una nota'}</h2>
        <p className="hsn-sub">Quien abra el paquete {entry.code} la verá. Puedes cambiarla mientras el paquete exista.</p>
      </div>
    </header>

    <div className="hsn-bar">
      <div className="hsn-tabs" role="group" aria-label="Modo de la nota">
      <Highlight className="hsn-tab-bg" value={tab} onValueChange={v => v && setTab(v)} click hover={false} controlledItems={false}
        transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 36 }}>
        <button type="button" data-value="write" className="hsn-tab" aria-pressed={tab === 'write'} onClick={() => setTab('write')}>Escribir</button>
        <button type="button" data-value="preview" className="hsn-tab" aria-pressed={tab === 'preview'} onClick={() => setTab('preview')}>Vista previa</button>
      </Highlight>
      </div>
      {tab === 'write' && <div className="hsn-tools" role="toolbar" aria-label="Formato">
        {TOOLS.map(tool => <button key={tool.id} type="button" className="hsn-tool" aria-label={tool.label} title={tool.label}
          onMouseDown={e => e.preventDefault()} onClick={() => applyTool(textareaRef.current, tool, value, setValue)}>{tool.glyph}</button>)}
      </div>}
    </div>

    <div className="hsn-body">
      <AnimatePresence mode="wait" initial={false}>
        {tab === 'write'
          ? <motion.div key="write" className="hsn-pane" initial={reduce ? false : { opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} exit={reduce ? { opacity: 0 } : { opacity: 0, x: -8 }} transition={{ duration: .14 }}>
            <textarea ref={textareaRef} className="hsn-textarea" value={value} maxLength={NOTE_MAX + 200} aria-label="Texto de la nota"
              placeholder={'Escribe aquí lo que quien reciba debe saber.\nPor ejemplo: «Las fotos buenas están en la carpeta /selección».'}
              onChange={e => setValue(e.target.value)} onKeyDown={onKeyDown} />
          </motion.div>
          : <motion.div key="preview" className="hsn-pane hsn-rendered" initial={reduce ? false : { opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} exit={reduce ? { opacity: 0 } : { opacity: 0, x: 8 }} transition={{ duration: .14 }}>
            {value.trim() ? <Markdown content={value} /> : <p className="hsn-empty">La nota está vacía.</p>}
          </motion.div>}
      </AnimatePresence>
    </div>

    <AnimatePresence>
      {state.status === 'error' && <motion.div className="hsn-alert" role="alert" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
        <span>{state.error}</span>
        {state.stale && <button type="button" className="hsn-link" onClick={applyCurrent}>Usar la versión actual</button>}
      </motion.div>}
      {confirmLeave && <motion.div className="hsn-alert hsn-alert--warn" role="alert" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
        <span>Tienes cambios sin guardar.</span>
        <span className="hsn-alert-actions">
          <button type="button" className="hsn-link" onClick={() => setConfirmLeave(false)}>Seguir editando</button>
          <button type="button" className="hsn-link hsn-link--danger" onClick={onClose}>Descartar</button>
        </span>
      </motion.div>}
    </AnimatePresence>

    <footer className="hsn-foot">
      <span className="hsn-hint">Markdown: **negrita**, _cursiva_, listas y enlaces. Ctrl + Enter guarda.</span>
      <span className="hsn-foot-actions">
        <CounterRing used={value.length} />
        <AnimatePresence>{state.status === 'saved' && <motion.span className="hsn-toast" role="status"
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6, filter: 'blur(4px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} exit={{ opacity: 0, y: -4 }} transition={{ duration: .2 }}>Guardado</motion.span>}</AnimatePresence>
        <button type="button" className="hsn-save" data-state={state.status} onClick={save} disabled={state.status === 'saving' || value.length > NOTE_MAX || (!dirty && state.status !== 'error')}>
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span key={state.status === 'saving' ? 'saving' : state.status === 'saved' ? 'saved' : 'idle'} className="hsn-save-inner"
              initial={reduce ? { opacity: 0 } : { opacity: 0, scale: .4, filter: 'blur(4px)' }} animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }} exit={reduce ? { opacity: 0 } : { opacity: 0, scale: .4, filter: 'blur(4px)' }}
              transition={{ type: 'spring', visualDuration: .22, bounce: 0 }}>
              {state.status === 'saving' ? <><span className="hsn-spin" aria-hidden="true" />Guardando</>
                : state.status === 'saved' ? <><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.2 4.2L19 7" /></svg>Guardada</>
                  : savedValue ? 'Guardar cambios' : 'Guardar nota'}
            </motion.span>
          </AnimatePresence>
        </button>
      </span>
    </footer>
  </NoteSheet>;
}

/** Receiver: read the package note. Updates live when the sender edits it while it is open. */
export function NoteReader({ code, note, updatedAt, revision, onClose }) {
  const [copied, setCopied] = useState(false);
  const [flash, setFlash] = useState(false);
  const firstRevision = useRef(revision);
  const reduce = useReducedMotion();
  useEffect(() => { markNoteSeen(code, revision); }, [code, revision]);
  useEffect(() => {
    if (revision === firstRevision.current) return undefined;
    setFlash(true);
    const t = setTimeout(() => setFlash(false), 2200);
    return () => clearTimeout(t);
  }, [revision]);
  async function copy() {
    try { await navigator.clipboard.writeText(note); } catch { /* clipboard blocked */ }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }
  return <NoteSheet label="Nota del paquete" onClose={onClose}>
    <header className="hsn-head">
      <span className="hsn-mark" aria-hidden="true"><NoteIcon /></span>
      <div>
        <h2 className="hsn-title">Nota del paquete {code}</h2>
        <p className="hsn-sub">Escrita por quien envió el paquete{updatedAt ? `, actualizada ${relativeTime(updatedAt)}` : ''}.</p>
      </div>
    </header>
    <AnimatePresence>{flash && <motion.p className="hsn-flash" role="status" initial={reduce ? { opacity: 0 } : { opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>La nota se acaba de actualizar.</motion.p>}</AnimatePresence>
    <motion.div key={revision} className="hsn-body hsn-rendered hsn-reading" initial={reduce ? false : { opacity: .4 }} animate={{ opacity: 1 }} transition={{ duration: .3 }}>
      {note.trim() ? <Markdown content={note} /> : <p className="hsn-empty">Quien envía borró la nota.</p>}
    </motion.div>
    <footer className="hsn-foot">
      <span className="hsn-hint">Solo quien envió el paquete puede cambiar esta nota.</span>
      <span className="hsn-foot-actions">
        <button type="button" className="hsn-secondary" onClick={copy} disabled={!note.trim()}>{copied ? 'Copiada' : 'Copiar texto'}</button>
        <button type="button" className="hsn-save" onClick={onClose}><span className="hsn-save-inner">Listo</span></button>
      </span>
    </footer>
  </NoteSheet>;
}
