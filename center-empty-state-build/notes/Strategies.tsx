// «Cómo se guardan tus notas»: las estrategias que usa el motor, en tarjetas blancas con insignia numerada azul y las secciones
// «Cuándo sirve / A cambio» (el estilo de las imágenes de referencia que dio el dueño). Debajo, los números reales del bus de
// eventos y la auditoría de la cadena (Java) bajo pedido. Nada es decorativo: cada tarjeta describe código que existe en
// notes-engine (events.go, table.go).
import React, { useEffect, useState } from 'react';
import { notesApi } from './api';
import { ShieldIcon } from './icons';
import { StepsPill, type Step } from './motion';
import type { AuditReport } from './types';

interface Strategy { n: number; title: string; here: string; when: string; cost: string; diagram: Diagram }
type Diagram = 'fanout' | 'compete' | 'dlq' | 'saga' | 'snapshot' | 'travel' | 'mor' | 'compact';

const STRATEGIES: readonly Strategy[] = [
  { n: 1, title: 'Publicar y suscribirse (fan-out)', diagram: 'fanout',
    here: 'Cada código nuevo de Hashcod Send se publica una vez y le llega a tres suscriptores: el que lo escribe en Códigos, las estadísticas y el índice de búsqueda.',
    when: 'Un mismo hecho le interesa a varias partes que no deben esperarse entre sí.', cost: 'Cada suscriptor debe aguantar recibir el mismo mensaje dos veces.' },
  { n: 2, title: 'Consumidores en competencia', diagram: 'compete',
    here: 'Dos trabajadores toman de la misma cola; cada mensaje lo procesa uno solo (en Postgres con FOR UPDATE SKIP LOCKED).',
    when: 'Hay picos de trabajo y quieres repartirlo sin que dos hagan lo mismo.', cost: 'Se pierde el orden estricto entre mensajes.' },
  { n: 3, title: 'Reintentos con espera exponencial y cola de muertos', diagram: 'dlq',
    here: 'Un fallo pasajero se reintenta esperando cada vez más (con azar). Tras 6 intentos, o si el error es permanente, el mensaje va a la cola de muertos para revisarlo.',
    when: 'Fallos que se arreglan solos (red, bloqueo) sin perder lo que no se arregla.', cost: 'Un mensaje puede tardar más en aplicarse.' },
  { n: 4, title: 'Saga con compensación', diagram: 'saga',
    here: 'Exportar es una saga: instantánea → auditoría (Java) → documento (C#). Si un paso falla, se deshacen los anteriores y se borran los temporales.',
    when: 'Un proceso de varios pasos que no cabe en una sola transacción.', cost: 'Hay que escribir el «deshacer» de cada paso.' },
  { n: 5, title: 'Aislamiento por instantánea y puntero atómico', diagram: 'snapshot',
    here: 'Cada guardado escribe objetos nuevos y luego cambia el puntero HEAD con una comparación atómica. Quien lee ve una versión completa, nunca una a medias.',
    when: 'Lecturas coherentes mientras otros escriben.', cost: 'Dos escrituras a la vez: una reintenta.' },
  { n: 6, title: 'Viaje en el tiempo y vuelta atrás', diagram: 'travel',
    here: 'Las versiones quedan encadenadas con hash. Puedes ver una página como era, restaurarla, o volver todo el espacio a un momento.',
    when: 'Deshacer un error o ver qué cambió y cuándo.', cost: 'Guardar historia ocupa espacio (se limpia lo muy viejo).' },
  { n: 7, title: 'Fusión al leer frente a copia al escribir', diagram: 'mor',
    here: 'Un cambio pequeño se guarda como delta y se fusiona al leer; cada 16 deltas se escribe una instantánea completa (copia).',
    when: 'Muchas ediciones pequeñas y seguidas, como al escribir.', cost: 'Leer cuesta un poco más hasta la siguiente compactación.' },
  { n: 8, title: 'Compactación y limpieza', diagram: 'compact',
    here: 'La compactación junta los deltas; la limpieza borra objetos que ya ninguna versión usa, pero nunca uno de menos de 10 minutos.',
    when: 'Mantener el almacenamiento pequeño sin romper lecturas en curso.', cost: 'Lo limpiado ya no se puede recuperar.' },
];

/** Diagramas lineales propios (24 px de rejilla, trazo 1.5, radio 2) para cada estrategia. */
function Mini({ kind }: { kind: Diagram }) {
  const box = (x: number, y: number, w = 22, h = 14, accent = false) => <rect x={x} y={y} width={w} height={h} rx="2" className={accent ? 'is-accent' : ''} />;
  const arrow = (x1: number, y1: number, x2: number, y2: number) => <path d={`M${x1} ${y1}L${x2} ${y2}`} markerEnd="url(#hnt-arrow)" />;
  let g: React.ReactNode;
  switch (kind) {
    case 'fanout': g = <>{box(6, 25, 22, 14, true)}{box(70, 5)}{box(70, 25)}{box(70, 45)}{arrow(28, 32, 68, 12)}{arrow(28, 32, 68, 32)}{arrow(28, 32, 68, 52)}</>; break;
    case 'compete': g = <>{box(6, 25, 30, 14, true)}{box(70, 12)}{box(70, 38)}{arrow(36, 30, 68, 19)}{arrow(36, 34, 68, 45)}</>; break;
    case 'dlq': g = <>{box(6, 25)}{box(46, 25, 22, 14, true)}{box(70, 50, 22, 10)}{arrow(28, 32, 44, 32)}<path d="M57 25c0-12 18-12 18 0" markerEnd="url(#hnt-arrow)" />{arrow(62, 39, 76, 49)}</>; break;
    case 'saga': g = <>{box(4, 25)}{box(37, 25, 22, 14, true)}{box(70, 25)}{arrow(26, 30, 35, 30)}{arrow(59, 30, 68, 30)}<path d="M70 43 Q48 58 26 43" className="is-dashed" markerEnd="url(#hnt-arrow)" /></>; break;
    case 'snapshot': g = <>{box(10, 40)}{box(44, 40)}{box(70, 40, 22, 14, true)}<path d="M50 8h12v12" /><path d="M56 20 L80 38" markerEnd="url(#hnt-arrow)" /><text x="40" y="16">HEAD</text></>; break;
    case 'travel': g = <><path d="M6 32h86" />{[14, 34, 54, 74].map((x, i) => <circle key={x} cx={x} cy="32" r="4" className={i === 3 ? 'is-accent' : ''} />)}<path d="M74 22 Q44 6 14 22" className="is-dashed" markerEnd="url(#hnt-arrow)" /></>; break;
    case 'mor': g = <>{box(6, 20, 30, 24, true)}{box(44, 20, 10, 24)}{box(58, 20, 10, 24)}{box(72, 20, 10, 24)}<path d="M40 50h46" className="is-dashed" /></>; break;
    case 'compact': g = <>{box(6, 8, 10, 10)}{box(20, 8, 10, 10)}{box(34, 8, 10, 10)}{box(6, 22, 10, 10)}{box(20, 22, 10, 10)}{arrow(48, 20, 62, 32)}{box(64, 26, 28, 20, true)}</>; break;
  }
  return (
    <svg className="hnt-strat-mini" viewBox="0 0 96 64" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <defs><marker id="hnt-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M1 1l6 3-6 3" /></marker></defs>
      {g}
    </svg>
  );
}

type Events = Awaited<ReturnType<typeof notesApi.events>>;

export function Strategies({ auditAvailable }: { auditAvailable: boolean }) {
  const [events, setEvents] = useState<Events | null>(null);
  const [eventsError, setEventsError] = useState('');
  const [audit, setAudit] = useState<{ steps: Step[]; started: number; report?: AuditReport; error?: string } | null>(null);
  useEffect(() => {
    let alive = true;
    notesApi.events().then(e => { if (alive) setEvents(e); }, e => { if (alive) setEventsError(e instanceof Error ? e.message : 'Sin datos'); });
    return () => { alive = false; };
  }, []);
  const runAudit = async () => {
    const started = performance.now();
    setAudit({ started, steps: [{ id: 'a', label: 'Verificando la cadena de versiones con Java', state: 'running' }] });
    try {
      const { audit: report } = await notesApi.audit();
      setAudit({ started, report, steps: [{ id: 'a', label: report.ok ? 'Cadena verificada' : 'La cadena tiene errores', state: report.ok ? 'done' : 'failed', detail: `${report.manifests} versiones · ${report.objects} objetos` }] });
    } catch (e) {
      setAudit({ started, error: e instanceof Error ? e.message : 'No se pudo auditar.', steps: [{ id: 'a', label: 'No se pudo auditar', state: 'failed' }] });
    }
  };
  return (
    <section className="hnt-strat" aria-labelledby="hnt-strat-title">
      <header className="hnt-strat-head">
        <div>
          <h2 id="hnt-strat-title">Cómo se guardan tus notas</h2>
          <p>Cada nota se cifra con una llave propia de tu cuenta (AES-256-GCM) y viaja por https con TLS mutuo hasta el motor. Estas son las estrategias que lo hacen fiable.</p>
        </div>
        <button type="button" className="hnt-btn" onClick={runAudit} disabled={!auditAvailable || audit?.steps[0].state === 'running'}
          title={auditAvailable ? 'Comprueba con Java que ninguna versión fue alterada' : 'La auditoría no está disponible en este servidor'}>
          <ShieldIcon /> Auditar mi historial
        </button>
      </header>
      {audit ? (
        <div className="hnt-strat-audit">
          <StepsPill steps={audit.steps} startedAt={audit.started} label="Auditando" />
          {audit.report && !audit.report.ok ? <ul className="hnt-strat-errors">{audit.report.errors.slice(0, 6).map((e, i) => <li key={i}>{e}</li>)}</ul> : null}
          {audit.report?.ok ? <p className="hnt-muted">Ancla de la cadena: <code>{audit.report.anchor.slice(0, 16)}…</code></p> : null}
          {audit.error ? <p className="hnt-inline-error" role="alert">{audit.error}</p> : null}
        </div>
      ) : null}
      <ol className="hnt-strat-grid">
        {STRATEGIES.map(s => (
          <li key={s.n} className="hnt-strat-card">
            <div className="hnt-strat-top"><span className="hnt-strat-badge">{s.n}</span><Mini kind={s.diagram} /></div>
            <h3>{s.title}</h3>
            <p>{s.here}</p>
            <dl>
              <div><dt>Cuándo sirve</dt><dd>{s.when}</dd></div>
              <div><dt>A cambio</dt><dd>{s.cost}</dd></div>
            </dl>
          </li>
        ))}
      </ol>
      <div className="hnt-strat-live">
        <h3>Bus de eventos de tu cuenta, ahora</h3>
        {eventsError ? <p className="hnt-muted">{eventsError}</p> : !events ? <p className="hnt-muted">Cargando…</p> : (
          <div className="hnt-table-wrap">
            <table className="hnt-table">
              <thead><tr><th>Suscriptor</th><th>Tema</th><th>Procesados</th><th>Reintentos</th><th>Fallidos</th><th>En cola</th></tr></thead>
              <tbody>
                {(events.subscribers ?? []).map(s => (
                  <tr key={s.name}><td data-label="Suscriptor">{s.name}</td><td data-label="Tema">{s.topic}</td><td data-label="Procesados">{s.processed}</td>
                    <td data-label="Reintentos">{s.retried}</td><td data-label="Fallidos">{s.failed}</td><td data-label="En cola">{s.queued}</td></tr>
                ))}
              </tbody>
            </table>
            <p className="hnt-muted">Mensajes en la cola de muertos: <strong>{events.deadLetters}</strong>. Los números son de este proceso del motor desde que arrancó.</p>
          </div>
        )}
      </div>
    </section>
  );
}
