// Bitácora diaria, debajo de Actividad (platform-journal-lib.php, docs/JOURNAL.md): un paso por día con lo que hizo la persona
// (entrar, abrir herramientas —cada una es un cobro RaaS con su precio— y subir archivos), el de hoy activo, los anteriores completados. Los
// registros están encadenados con HMAC en el servidor y no se pueden borrar; si alguien los altera, aquí sale «Cadena alterada».
// Stepper y StatusIndicator de jalco-ui (ui.justinlevine.me, MIT; ./jalco-ui.jsx).
import React from 'react';
import { Stepper, StepperItem, StatusIndicator } from './jalco-ui';
import './journal.css';

const FIRST_DAYS = 4;
const money = n => `US$${Number(n || 0).toFixed(2)}`;
const dayLabel = (day, today) => {
  const date = new Date(day + 'T12:00:00Z');
  const text = date.toLocaleDateString('es-DO', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  return day === today ? `Hoy · ${text}` : text.charAt(0).toUpperCase() + text.slice(1);
};
const time = t => new Date(t * 1000).toLocaleTimeString('es-DO', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const KIND = { visit: 'Entrada', raas: 'RaaS', upload: 'Files' };

export default function PlatformJournal() {
  const [data, setData] = React.useState(null), [failed, setFailed] = React.useState(false), [all, setAll] = React.useState(false);
  const load = React.useCallback(async () => {
    try {
      const response = await fetch('/api/platform-journal', { credentials: 'same-origin', cache: 'no-store', headers: { 'X-Requested-With': 'XMLHttpRequest', 'X-Hashcod-Time-Zone': Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } });
      const json = await response.json();
      if (!response.ok || !json?.ok || !Array.isArray(json.days)) throw new Error('journal');
      setData(json); setFailed(false);
    } catch { setFailed(true); }
  }, []);
  React.useEffect(() => {
    void load();
    // La visita del día se anota al entrar (Actividad) y cada cobro al abrir una herramienta (Toolbook, otro bundle).
    const events = ['hashcod:visit-recorded', 'hashcod:raas-recorded', 'hashcod:file-vault-saved', 'hashcod:signed-in'];
    events.forEach(name => window.addEventListener(name, load));
    const wake = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', wake);
    return () => { events.forEach(name => window.removeEventListener(name, load)); document.removeEventListener('visibilitychange', wake); };
  }, [load]);

  if (failed && !data) return <section className="v-calendar-example v-journal" aria-label="Bitácora diaria"><span className="v-calendar-example__eyebrow">Bitácora</span><p className="v-journal__muted">La bitácora no está disponible ahora.</p></section>;
  if (!data) return null;
  const days = data.days.some(d => d.day === data.today) ? data.days : [{ day: data.today, entries: [], usd: 0, actions: 0 }, ...data.days];
  const shown = all ? days : days.slice(0, FIRST_DAYS);
  return <section id="d5FirstScreenJournal" className="v-calendar-example v-journal" aria-label="Bitácora diaria">
    <div className="v-journal__head">
      <div className="v-calendar-example__intro">
        <span className="v-calendar-example__eyebrow">Bitácora</span>
        <p>Lo que hiciste cada día, con su cobro RaaS. Queda encadenado y no se puede borrar.</p>
      </div>
      <StatusIndicator size="sm" status={data.verified ? 'operational' : 'major-outage'} label={data.verified ? 'Cadena íntegra' : 'Cadena alterada'}
        title={data.verified ? `${data.count} registros encadenados · ${data.head || ''}` : 'Un registro fue modificado o quitado fuera de la plataforma.'} />
    </div>
    <Stepper className="v-journal__steps">
      {shown.map(day => <StepperItem key={day.day} status={day.day === data.today ? 'active' : 'completed'} title={dayLabel(day.day, data.today)}
        description={day.actions ? `${day.actions} ${day.actions === 1 ? 'paso' : 'pasos'}${day.usd > 0 ? ` · ${money(day.usd)} RaaS` : ''}` : 'Todavía nada hoy: abre una herramienta o sube un archivo.'}>
        {day.entries.length > 0 && <ul className="v-journal__entries">
          {day.entries.slice().reverse().map((entry, i) => <li key={entry.t + '-' + i} data-kind={entry.kind}>
            <time dateTime={new Date(entry.t * 1000).toISOString()}>{time(entry.t)}</time>
            <span className="v-journal__label">{entry.label}</span>
            {entry.usd > 0 ? <span className="v-journal__usd">{money(entry.usd)}</span> : <span className="v-journal__tag">{KIND[entry.kind] || ''}</span>}
          </li>)}
        </ul>}
      </StepperItem>)}
    </Stepper>
    {days.length > FIRST_DAYS && <button type="button" className="v-journal__more" onClick={() => setAll(value => !value)}>{all ? 'Ver menos días' : `Ver ${days.length - FIRST_DAYS} días anteriores`}</button>}
    <div className="v-activity-raas-total v-journal__total"><span>RaaS del mes · {data.month}</span><strong>{money(data.monthUsd)}</strong></div>
    <p className="v-journal__muted">{data.owner === 'account' ? 'Guardada en tu cuenta: la ves en cualquier dispositivo.' : 'Guardada en este navegador. Inicia sesión para que siga a tu cuenta.'}</p>
  </section>;
}
