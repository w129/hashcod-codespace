import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Pause, Play, RotateCcw, Trash2 } from 'lucide-react';
import { cleanLink, elapsed, emptyCountdown, emptyStopwatch, formatTime, pauseCountdown, remaining, resumeCountdown, startCountdown, toggleStopwatch } from './core';

export function FocusPanel({ state, update, now }) {
  const [mode, setMode] = useState('focus'), [focusMinutes, setFocusMinutes] = useState('25'), [timerMinutes, setTimerMinutes] = useState('5');
  const timer = state[mode], watchMode = mode === 'stopwatch', seconds = watchMode ? elapsed(state.stopwatch, now) : remaining(timer, now);
  const running = watchMode ? state.stopwatch.running : timer.deadline !== null;
  const rawMinutes = mode === 'focus' ? focusMinutes : timerMinutes, validMinutes = Number(rawMinutes) >= 1 && Number(rawMinutes) <= 1440;
  function toggle() {
    if (watchMode) update(current => ({ ...current, stopwatch: toggleStopwatch(current.stopwatch) }));
    else update(current => ({ ...current, [mode]: current[mode].deadline !== null ? pauseCountdown(current[mode]) : current[mode].remaining > 0 ? resumeCountdown(current[mode]) : startCountdown(Number(rawMinutes) * 60, mode === 'focus' ? 'Enfoque' : 'Temporizador') }));
  }
  return <div className="hni-panel"><div className="hni-segment" aria-label="Tipo de reloj">{[['focus','Enfoque'],['timer','Temporizador'],['stopwatch','Cronómetro']].map(([id,label]) => <button type="button" key={id} aria-pressed={mode === id} onClick={() => setMode(id)}>{label}</button>)}</div>
    <span className="hni-eyebrow">{watchMode ? 'TU TIEMPO, A TU RITMO' : timer.phase || 'UN MOMENTO PARA CONCENTRARTE'}</span>
    <div className="hni-digits" aria-label={watchMode ? 'Tiempo del cronómetro' : 'Tiempo restante'}>{formatTime(seconds, !watchMode)}</div>
    {!watchMode && <progress className="hni-progress" aria-label="Progreso del temporizador" value={timer.duration > 0 ? Math.max(0, Math.min(1, 1 - seconds / timer.duration)) : 0} max="1" />}
    <div className="hni-controls"><button type="button" className="hni-primary" disabled={!watchMode && !seconds && !validMinutes} onClick={toggle}>{running ? <Pause size={15} /> : <Play size={15} />}{running ? 'Pausar' : seconds > 0 ? 'Continuar' : 'Iniciar'}</button><button type="button" className="hni-soft" onClick={() => update(current => ({ ...current, [mode]: watchMode ? emptyStopwatch() : emptyCountdown() }))}><RotateCcw size={14} />Reiniciar</button></div>
    {!watchMode && <label className="hni-field">Duración en minutos<input type="number" min="1" max="1440" step="1" value={rawMinutes} disabled={seconds > 0 || running} onChange={event => mode === 'focus' ? setFocusMinutes(event.target.value) : setTimerMinutes(event.target.value)} /></label>}
    {mode === 'focus' && <button type="button" className="hni-text-button" disabled={running} onClick={() => update(current => ({ ...current, focus: startCountdown(300, 'Descanso') }))}>Empezar descanso de 5 minutos</button>}
    <p className="hni-footnote">El tiempo continúa al minimizar la isla y se recupera después de recargar. No bloquea ninguna herramienta.</p>
  </div>;
}
export function NotesPanel({ state, update, report }) {
  const [task, setTask] = useState('');
  function add(event) { event.preventDefault(); const text = task.trim(); if (!text || state.tasks.length >= 100) return; update(current => current.tasks.length >= 100 ? current : ({ ...current, tasks: [...current.tasks, { id: crypto.randomUUID(), text: text.slice(0, 500), done: false }] })); setTask(''); }
  function download() {
    const content = state.note + '\n\n' + state.tasks.map(item => `- [${item.done ? 'x' : ' '}] ${item.text}`).join('\n');
    const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' })), link = document.createElement('a');
    link.href = url; link.download = 'notas-nabyscape.md'; document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
    report('Se descargaron tus notas y tareas en Markdown.');
  }
  return <div className="hni-panel"><div className="hni-section-title"><h3>Una idea, a mano.</h3><button type="button" aria-label="Descargar notas y tareas" onClick={download}><Download size={17} /></button></div>
    <label className="hni-field">Notas rápidas<textarea aria-label="Nota de NabyScape" rows="5" maxLength="50000" value={state.note} onChange={event => { const note = event.target.value.slice(0, 50000); update(current => ({ ...current, note })); }} placeholder="Escribe sin perder lo que estabas haciendo…" /></label><p className="hni-footnote">{state.note.length.toLocaleString('es-DO')} / 50 000 · En este navegador y esta cuenta.</p>
    <form className="hni-task-form" onSubmit={add}><label className="hni-sr" htmlFor="hni-new-task">Nueva tarea</label><input id="hni-new-task" maxLength="500" value={task} onChange={event => setTask(event.target.value)} placeholder="¿Qué sigue?" /><button type="submit" className="hni-primary" disabled={!task.trim() || state.tasks.length >= 100}>Añadir</button></form>
    <ul className="hni-tasks" aria-label="Tareas de NabyScape">{state.tasks.map(item => <li key={item.id}><label><input type="checkbox" checked={item.done} onChange={event => { const done = event.target.checked; update(current => ({ ...current, tasks: current.tasks.map(value => value.id === item.id ? { ...value, done } : value) })); }} /><span className={item.done ? 'hni-done' : ''}>{item.text}</span></label><button type="button" aria-label={`Eliminar tarea ${item.text}`} onClick={() => update(current => ({ ...current, tasks: current.tasks.filter(value => value.id !== item.id) }))}><Trash2 size={14} /></button></li>)}</ul>
    {!state.tasks.length && <p className="hni-footnote">Tus próximas tareas aparecerán aquí.</p>}
  </div>;
}
export function UtilitiesPanel({ now, report }) {
  const date = new Date(now), [month, setMonth] = useState(() => new Date(date.getFullYear(), date.getMonth(), 1));
  const [link, setLink] = useState(''), [cleaned, setCleaned] = useState(''), [awake, setAwake] = useState(false), wake = useRef(null), alive = useRef(true);
  const first = (month.getDay() + 6) % 7, days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  useEffect(() => () => { alive.current = false; wake.current?.release().catch(() => {}); }, []);
  async function keepAwake() {
    try { if (wake.current && !wake.current.released) { await wake.current.release(); return; }
      const sentinel = await navigator.wakeLock.request('screen'); if (!alive.current) { await sentinel.release(); return; }
      wake.current = sentinel; setAwake(true); sentinel.addEventListener('release', () => { if (alive.current) setAwake(false); });
    } catch { report('Este navegador no pudo mantener la pantalla encendida.'); }
  }
  return <div className="hni-panel"><div className="hni-clock">{date.toLocaleTimeString('es-DO', { hour: '2-digit', minute: '2-digit' })}<small>{date.toLocaleDateString('es-DO', { weekday: 'long', day: 'numeric', month: 'long' })}</small></div>
    <div className="hni-calendar"><header><button type="button" aria-label="Mes anterior" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth()-1, 1))}><ChevronLeft size={16} /></button><strong>{month.toLocaleDateString('es-DO', { month: 'long', year: 'numeric' })}</strong><button type="button" aria-label="Mes siguiente" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth()+1, 1))}><ChevronRight size={16} /></button></header><div className="hni-calendar-grid">{['L','M','X','J','V','S','D'].map((day, n) => <small key={`day${n}`}>{day}</small>)}{Array.from({length:first}, (_,n) => <span key={`blank${n}`} />)}{Array.from({length:days}, (_,n) => <span key={n} className={month.getFullYear() === date.getFullYear() && month.getMonth() === date.getMonth() && n+1 === date.getDate() ? 'is-today' : ''}>{n+1}</span>)}</div></div>
    <form onSubmit={event => { event.preventDefault(); try { setCleaned(cleanLink(link)); } catch (error) { report(error.message); } }}><label className="hni-field">Limpiar enlaces<input type="url" maxLength="4096" value={link} onChange={event => { setLink(event.target.value); setCleaned(''); }} placeholder="https://…?utm_source=…" required /></label><button type="submit" className="hni-soft">Quitar seguimiento</button></form>
    {cleaned && <div><label className="hni-field">Enlace limpio<input value={cleaned} readOnly onFocus={event => event.target.select()} /></label><button type="button" className="hni-text-button" onClick={async () => { try { await navigator.clipboard.writeText(cleaned); report('Enlace limpio copiado.'); } catch { report('Selecciona el enlace limpio y cópialo manualmente.'); } }}>Copiar enlace</button></div>}
    {navigator.wakeLock && <button type="button" className="hni-soft" aria-pressed={awake} onClick={keepAwake}>{awake ? 'Dejar que la pantalla descanse' : 'Mantener pantalla encendida'}</button>}
    <p className="hni-footnote">No lee el portapapeles automáticamente. Mantener la pantalla encendida depende del navegador y de que esta pestaña esté visible.</p>
  </div>;
}
