import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import TortoiseIcon from './TortoiseIcon';
import { bump, faceLightness, initial, inkFor, modeAt, MODE_TEXT, restore, serialize, stimulus } from './tortoise-machine';
import './tortoise.css';

// Tortoise button, right of the constancias tool. Its face is the battery of a Grey Walter "Machina Speculatrix" (see tortoise-machine.js):
// the more the platform is used, the lighter it gets. State lives in this browser only (localStorage); nothing is sent anywhere.
const KEY = 'hashcod-tortoise-v1';
const STIMULI = ['hashcod:platform-entered', 'hashcod:notebook-open', 'hashcod:diagrams-open', 'hashcod:backend-open', 'hashcod:drawdb-open', 'hashcod:pack-open', 'hashcod:pi-open', 'hashcod:bash-open', 'hashcod:builder-open', 'hashcod:ocr-open', 'hashcod:storage-unlocked'];
const OBSTACLES = ['hashcod:storage-locked', 'hashcod:pro-required'];
const CONTROLS = 'button, a[href], [role="button"], summary, input[type="file"], [role="tab"]';
const read = () => { try { return window.localStorage.getItem(KEY); } catch { return null; } };
const write = text => { try { window.localStorage.setItem(KEY, text); } catch { /* private mode or blocked storage: it just starts fresh next time */ } };

export default function TortoiseButton() {
  const machine = useRef(null);
  if (machine.current === null) machine.current = restore(read() || '', Date.now());
  const [, force] = useState(0), [open, setOpen] = useState(false), [anchor, setAnchor] = useState(null);
  const button = useRef(null), lastSave = useRef(0), timer = useRef(0);
  const refresh = useCallback(() => force(n => n + 1), []);

  const persist = useCallback((now, immediate) => {
    if (!immediate && now - lastSave.current < 2000) { if (!timer.current) timer.current = setTimeout(() => { timer.current = 0; write(serialize(machine.current)); lastSave.current = Date.now(); }, 2000); return; }
    lastSave.current = now; write(serialize(machine.current));
  }, []);

  useEffect(() => {
    const feel = event => {
      if (event && event.type === 'pointerdown' && (event.isTrusted === false || !(event.target instanceof Element) || !event.target.closest(CONTROLS) || event.target.closest('.hashcod-tortoise'))) return;
      const now = Date.now(); machine.current = stimulus(machine.current, now); persist(now); refresh();
    };
    const touch = () => { const now = Date.now(); machine.current = bump(machine.current, now); refresh(); };
    document.addEventListener('pointerdown', feel, true);
    for (const name of STIMULI) window.addEventListener(name, feel);
    for (const name of OBSTACLES) window.addEventListener(name, touch);
    const idle = setInterval(refresh, 1000);                         // the mode follows the clock: light fades, the eye starts scanning again
    const leave = () => persist(Date.now(), true);
    window.addEventListener('pagehide', leave);
    return () => {
      document.removeEventListener('pointerdown', feel, true);
      for (const name of STIMULI) window.removeEventListener(name, feel);
      for (const name of OBSTACLES) window.removeEventListener(name, touch);
      clearInterval(idle); clearTimeout(timer.current); window.removeEventListener('pagehide', leave); persist(Date.now(), true);
    };
  }, [persist, refresh]);

  useEffect(() => {
    if (!open) return undefined;
    const rect = button.current?.getBoundingClientRect(); if (rect) setAnchor({ left: rect.left + rect.width / 2, top: rect.bottom + 8 });
    const close = event => { if (event.type === 'keydown' ? event.key === 'Escape' : !event.target.closest?.('.hashcod-tortoise, .htw-pop')) setOpen(false); };
    document.addEventListener('keydown', close); document.addEventListener('pointerdown', close);
    return () => { document.removeEventListener('keydown', close); document.removeEventListener('pointerdown', close); };
  }, [open]);

  const now = Date.now(), state = machine.current, mode = modeAt(state, now), [label, note] = MODE_TEXT[mode];
  const percent = Math.round(state.charge * 100);
  return <span className="htw-slot">
    <button ref={button} id="d5TortoiseTrigger" type="button" className="hashcod-file-vault-trigger hashcod-pdf-extract-trigger hashcod-tortoise" data-mode={mode}
      style={{ background: `hsl(0 0% ${faceLightness(state.charge)}%)`, color: inkFor(state.charge) }}
      aria-label={`Tortuga de Grey Walter: ${label}, carga ${percent} %`} aria-haspopup="dialog" aria-expanded={open ? 'true' : 'false'} title={`Tortuga · ${label} · ${percent} %`}
      onClick={() => setOpen(value => !value)}><TortoiseIcon /></button>
    <small className="htw-caption" lang="en">The more I degrade, the worse I get.</small>
    {open && anchor && createPortal(<div className="htw-pop" role="dialog" aria-label="Tortuga de Grey Walter" style={{ left: anchor.left, top: anchor.top }}>
      <strong>Tortuga de Grey Walter</strong>
      <span className="htw-sub">Machina Speculatrix</span>
      <p role="status" className="htw-mode" data-mode={mode}><b>{label}</b><br />{note}</p>
      <div className="htw-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label="Carga de la tortuga"><span style={{ width: `${percent}%` }} /></div>
      <span className="htw-stats">Carga {percent} % · {state.events} interacciones contadas{state.ignored ? ` · ${state.ignored} ráfagas ignoradas` : ''}</span>
      <p className="htw-help">Cuanto más usas la plataforma, más se carga y más clara se vuelve. Se guarda solo en este navegador.</p>
    </div>, document.body)}
  </span>;
}
