// Dos animaciones adaptadas de marked.dev (referencias que dio el dueño):
//  - StepsPill: «un estado de trabajo dibujado con puntos, no con un spinner». Mientras trabaja, una barra de puntos se llena;
//    al terminar se pliega en una píldora «Listo en 0,4 s» que se abre en una línea de tiempo punteada con cada paso.
//  - FilePill: «una píldora de archivo que se borra hasta un visto». Al tocar la papelera la píldora se vacía y se encoge en una
//    píldora más chica con un visto y la palabra «Quitado».
// Hechas de nuevo con los tokens de Notas (sin copiar su código), con prefers-reduced-motion y anuncios para lectores de pantalla.
import React, { useEffect, useRef, useState } from 'react';
import { CheckIcon, ChevronIcon, CloseIcon, TrashIcon } from './icons';

export type StepState = 'pending' | 'running' | 'done' | 'failed' | 'skipped';
export interface Step { id: string; label: string; state: StepState; detail?: string }

const DOTS = 14;

export function StepsPill({ steps, startedAt, label = 'Trabajando', className = '' }: { steps: Step[]; startedAt: number; label?: string; className?: string }) {
  const finished = steps.every(s => s.state === 'done' || s.state === 'failed' || s.state === 'skipped');
  const failed = steps.some(s => s.state === 'failed');
  const [open, setOpen] = useState(false);
  const [endedAt, setEndedAt] = useState<number | null>(null);
  useEffect(() => { if (finished && endedAt === null) setEndedAt(performance.now()); if (!finished) setEndedAt(null); }, [finished, endedAt]);
  const done = steps.filter(s => s.state !== 'pending' && s.state !== 'running').length;
  const lit = Math.round((done / Math.max(1, steps.length)) * DOTS);
  const secs = endedAt !== null ? Math.max(0.1, (endedAt - startedAt) / 1000) : 0;
  const current = steps.find(s => s.state === 'running');
  return (
    <div className={`hnt-steps ${finished ? 'is-finished' : 'is-working'} ${failed ? 'has-failed' : ''} ${open ? 'is-open' : ''} ${className}`}>
      {!finished ? (
        <div className="hnt-steps-bar" role="status" aria-live="polite">
          <span className="hnt-steps-dots" aria-hidden="true">
            {Array.from({ length: DOTS }, (_, i) => <i key={i} className={i < lit ? 'is-lit' : i === lit ? 'is-next' : ''} style={{ animationDelay: `${(i % DOTS) * 70}ms` }} />)}
          </span>
          <span className="hnt-steps-label">{current?.label ?? label}…</span>
        </div>
      ) : (
        <button type="button" className="hnt-steps-pill" aria-expanded={open} onClick={() => setOpen(o => !o)}>
          <span className="hnt-steps-mark" aria-hidden="true">{failed ? <CloseIcon /> : <CheckIcon />}</span>
          <span>{failed ? 'Terminado con avisos' : 'Listo'} en {secs.toLocaleString('es', { maximumFractionDigits: 1 })} s</span>
          <ChevronIcon className="hnt-steps-chev" />
        </button>
      )}
      {finished && open ? (
        <ol className="hnt-steps-timeline">
          {steps.map(s => (
            <li key={s.id} className={`is-${s.state}`}>
              <span className="hnt-steps-node" aria-hidden="true">{s.state === 'done' ? <CheckIcon /> : s.state === 'failed' ? <CloseIcon /> : null}</span>
              <span className="hnt-steps-text"><strong>{s.label}</strong>{s.detail ? <small>{s.detail}</small> : null}</span>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

type PillPhase = 'idle' | 'emptying' | 'done';

export function FilePill({ name, meta, icon, onDelete, onGone, deleteLabel = 'Quitar' }: {
  name: string; meta?: string; icon?: React.ReactNode; onDelete: () => Promise<void>; onGone: () => void; deleteLabel?: string;
}) {
  const [phase, setPhase] = useState<PillPhase>('idle');
  const [error, setError] = useState('');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  async function run() {
    setError('');
    setPhase('emptying');
    try {
      await Promise.all([onDelete(), new Promise(r => setTimeout(r, reduce ? 0 : 420))]);
      setPhase('done');
      timer.current = window.setTimeout(onGone, reduce ? 600 : 1400);
    } catch (e) {
      setPhase('idle');
      setError(e instanceof Error ? e.message : 'No se pudo quitar.');
    }
  }
  return (
    <span className={`hnt-filepill is-${phase}`}>
      {phase === 'done' ? (
        <span className="hnt-filepill-done" role="status"><CheckIcon /> Quitado</span>
      ) : (
        <>
          <span className="hnt-filepill-body">
            {icon ? <span className="hnt-filepill-icon" aria-hidden="true">{icon}</span> : null}
            <span className="hnt-filepill-name">{name}</span>
            {meta ? <span className="hnt-filepill-meta">{meta}</span> : null}
          </span>
          <button type="button" className="hnt-filepill-trash" onClick={run} disabled={phase !== 'idle'} aria-label={`${deleteLabel} ${name}`} title={deleteLabel}>
            <TrashIcon />
          </button>
        </>
      )}
      {error ? <span className="hnt-filepill-error" role="alert">{error}</span> : null}
    </span>
  );
}

/** Esqueleto de carga (barras con brillo, como el estado de carga de Bklit UI). */
export function Skeleton({ lines = 3, className = '' }: { lines?: number; className?: string }) {
  return <div className={`hnt-skel ${className}`} aria-hidden="true">{Array.from({ length: lines }, (_, i) => <span key={i} style={{ width: `${88 - i * 17}%` }} />)}</div>;
}
