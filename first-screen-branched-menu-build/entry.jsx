import React from 'react';
import { createRoot } from 'react-dom/client';
import ShogiGate from './shogi/ShogiGate';
import BranchedMenu from './BranchedMenu';
import { ActivityGraph } from './ActivityGraph';
import { recordPlatformVisit } from './lib/platform-visits';
import { fetchRaasSummary } from './lib/platform-raas';
import { fetchSubscriptionStatus } from './lib/platform-subscription';
import './activity-graph.css';
import InfoCenter, { INFO_SECTIONS, isInfoSection } from './InfoCenter';
import AccountQrCard from './AccountQrCard';
import PlatformJournal from './PlatformJournal';

// Next to "Inicio": "Prueba" while the free trial month is active, "Suscripción" once Hashcod Pro is
// paid, nothing otherwise (free mode with neither). Reads the same /api/platform-period the checkout
// itself polls, independently — this is a different bundle, not shared state.
function SubscriptionBadge() {
  const [status, setStatus] = React.useState(null);
  React.useEffect(() => {
    let live = true;
    const read = () => fetchSubscriptionStatus().then(s => { if (live && s) setStatus(s); });
    read();
    const poll = setInterval(read, 60000);
    return () => { live = false; clearInterval(poll); };
  }, []);
  if (!status || (!status.pro && !status.trial && !status.guest)) return null;
  const variant = status.pro ? 'subscription' : status.guest ? 'guest' : 'trial';
  const text = status.pro ? 'Suscripción' : status.guest ? 'Invitado' : 'Prueba';
  return <span className={`bm-badge bm-badge--${variant}`}>{text}</span>;
}

const items = [
  {
    label: 'Inicio',
    badge: <SubscriptionBadge />,
    // Todo lo esencial de la plataforma: cada opción abre su sección del Centro de información (InfoCenter.jsx).
    children: INFO_SECTIONS.map(({ value, label, icon }) => ({ value, label, icon }))
  },
  {
    label: 'Componentes',
    children: [
      { value: 'buttons', label: 'Botones' },
      { value: 'overlays', label: 'Capas' }
    ]
  }
];

function navigate(value, item) {
  try {
    const url = new URL(window.location.href);
    url.hash = value;
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  } catch (_) {}

  try {
    window.dispatchEvent(new CustomEvent('hashcod:first-screen-branched-menu-select', {
      detail: { value, item }
    }));
  } catch (_) {}
}


const CALENDAR_WEEKDAYS = ['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do'];

const calendarIso = (date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const calendarSameDay = (left, right) =>
  Boolean(left && right) &&
  left.getFullYear() === right.getFullYear() &&
  left.getMonth() === right.getMonth() &&
  left.getDate() === right.getDate();

const calendarDayText = (date) =>
  date.toLocaleDateString('es-DO', {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  });

function CalendarExample() {
  const [today, setToday] = React.useState(() => new Date());
  const [visibleMonth, setVisibleMonth] = React.useState(
    () => new Date(today.getFullYear(), today.getMonth(), 1)
  );
  const [selected, setSelected] = React.useState(() => today);

  React.useEffect(() => {
    let currentDay = today;
    let timer;
    const refresh = () => {
      const now = new Date();
      if (!calendarSameDay(now, currentDay)) {
        const previousDay = currentDay;
        currentDay = now;
        setToday(now);
        // Follow today across midnight without replacing a user's chosen date/month.
        setSelected(current => calendarSameDay(current, previousDay) ? now : current);
        setVisibleMonth(current =>
          current.getFullYear() === previousDay.getFullYear() && current.getMonth() === previousDay.getMonth()
            ? new Date(now.getFullYear(), now.getMonth(), 1)
            : current
        );
      }
      window.clearTimeout(timer);
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = window.setTimeout(refresh, Math.max(1, midnight.getTime() - now.getTime() + 50));
    };
    refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pageshow', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [today]);

  const goToToday = () => {
    const now = new Date();
    setToday(now);
    setSelected(now);
    setVisibleMonth(new Date(now.getFullYear(), now.getMonth(), 1));
  };

  const year = visibleMonth.getFullYear();
  const monthIndex = visibleMonth.getMonth();
  const first = new Date(year, monthIndex, 1);
  const offset = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const cells = [];

  for (let index = 0; index < offset; index += 1) cells.push(null);
  for (let value = 1; value <= daysInMonth; value += 1) {
    cells.push(new Date(year, monthIndex, value));
  }
  while (cells.length % 7 !== 0) cells.push(null);

  const moveMonth = (amount) => {
    setVisibleMonth((current) =>
      new Date(current.getFullYear(), current.getMonth() + amount, 1)
    );
  };

  const summary = selected
    ? `${calendarDayText(selected)} · ${calendarSameDay(selected, today) ? 'Hoy' : 'Fecha seleccionada'}`
    : 'Selecciona una fecha.';

  return (
    <section
      id="d5FirstScreenCalendar"
      className="v-calendar-example"
      data-calendar-example="single"
      aria-label="Calendario"
    >
      <div className="v-calendar-example__intro">
        <span className="v-calendar-example__eyebrow">Calendario</span>
        <h3>La fecha de hoy</h3>
        <p id="d5CalendarTodayText" aria-live="polite">
          {today.toLocaleDateString('es-DO', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
        </p>
        <p>Consulta las fechas o vuelve a hoy.</p>
      </div>

      <div className="v-calendar" data-calendar-accent="black">
        <div className="v-calendar__header">
          <button
            id="d5CalendarPreviousMonth"
            className="v-calendar__nav"
            type="button"
            aria-label="Mes anterior"
            onClick={() => moveMonth(-1)}
          >
            <span aria-hidden="true">‹</span>
          </button>
          <strong id="d5CalendarMonthLabel" aria-live="polite">
            {visibleMonth.toLocaleDateString('es-DO', {
              month: 'long',
              year: 'numeric'
            })}
          </strong>
          <button
            id="d5CalendarNextMonth"
            className="v-calendar__nav"
            type="button"
            aria-label="Mes siguiente"
            onClick={() => moveMonth(1)}
          >
            <span aria-hidden="true">›</span>
          </button>
        </div>

        <div className="v-calendar__weekdays" aria-hidden="true">
          {CALENDAR_WEEKDAYS.map((weekday) => (
            <span key={weekday}>{weekday.slice(0, 2)}</span>
          ))}
        </div>

        <div className="v-calendar__grid" role="grid" aria-labelledby="d5CalendarMonthLabel">
          {cells.map((date, index) => {
            if (!date) {
              return <span className="v-calendar__blank" key={`blank-${index}`} aria-hidden="true" />;
            }

            const iso = calendarIso(date);
            const isSelected = calendarSameDay(date, selected);
            const isToday = calendarSameDay(date, today);

            return (
              <button
                className="v-calendar__day"
                type="button"
                role="gridcell"
                key={iso}
                data-calendar-date={iso}
                data-selected={isSelected ? 'true' : undefined}
                data-today={isToday ? 'true' : undefined}
                aria-current={isToday ? 'date' : undefined}
                aria-pressed={isSelected}
                aria-label={`${calendarDayText(date)}${isToday ? ', hoy' : ''}`}
                onClick={() => setSelected(date)}
              >
                <span
                  className="v-calendar__day-face"
                  data-selected-face={isSelected ? 'true' : undefined}
                >
                  {date.getDate()}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="v-calendar-example__summary" aria-live="polite">
        <p id="d5CalendarSummary" role="status">{summary}</p>
      </div>

      <div className="v-calendar-example__actions">
        <button id="d5CalendarToday" className="v-calendar-example__clear" type="button" onClick={goToToday}>
          Hoy
        </button>
        <button
          id="d5CalendarClear"
          className="v-calendar-example__clear"
          type="button"
          onClick={() => setSelected(undefined)}
        >
          Limpiar selección
        </button>
      </div>
    </section>
  );
}

// Below the calendar, permanently: no close button, no dismiss state, no condition that hides it.
// Every mount of this screen is a real entry into the platform, so it records one immediately and
// shows the visitor's own real history — never placeholder or sample data.
function PlatformActivity() {
  const [entries, setEntries] = React.useState([]);
  const [raas, setRaas] = React.useState(null);

  React.useEffect(() => {
    let live = true;
    recordPlatformVisit().then(data => {
      if (live && data) setEntries(data);
      window.dispatchEvent(new CustomEvent('hashcod:visit-recorded'));   // la bitácora anota la entrada del día
    });
    fetchRaasSummary().then(data => { if (live && data) setRaas(data); });
    return () => { live = false; };
  }, []);

  return (
    <section id="d5FirstScreenActivity" className="v-calendar-example v-activity-example" aria-label="Actividad en la plataforma">
      <div className="v-calendar-example__intro">
        <span className="v-calendar-example__eyebrow">Actividad</span>
        <p aria-live="polite">Cada entrada a Hashcod Codespace queda registrada aquí.</p>
      </div>
      <ActivityGraph data={entries} weeks={14} />
      {raas && raas.items.length > 0 && (
        <div className="v-activity-raas" aria-label="Consumo RaaS de este mes">
          <span className="v-calendar-example__eyebrow">RaaS este mes · {raas.month}</span>
          <ul>
            {raas.items.map(item => (
              <li key={item.key}><span>{item.label}</span><span>{item.count} × US${Number(item.price ?? raas.rate ?? 0).toFixed(2)}</span></li>
            ))}
          </ul>
          <div className="v-activity-raas-total"><span>Total acumulado</span><strong>US${raas.totalUsd.toFixed(2)}</strong></div>
        </div>
      )}
    </section>
  );
}

// Ticket icon (owner-supplied SVG, inlined). Tapping it is the only way to create an invite: only shown
// to a real, paid Hashcod Pro account (checked both here and, authoritatively, server-side). Creates a
// one-time link; the friend who opens it gets their own 5-day guest window, never this account's login
// or RaaS quota.
const InviteIcon = (
  <svg viewBox="0 0 512 512" width="18" height="18" aria-hidden="true" focusable="false">
    <path fill="currentColor" d="M466.089,139.805c-25.928,25.928-67.966,25.928-93.895,0c-25.929-25.928-25.928-67.967,0-93.895L326.284,0L0,326.284
      l45.911,45.911c25.928-25.928,67.967-25.928,93.895,0c25.928,25.928,25.928,67.967,0,93.895l45.91,45.91L512,185.716
      L466.089,139.805z M255.519,182.946l-21.298-21.298l21.213-21.213l21.298,21.298L255.519,182.946z M298.115,225.543
      l-21.299-21.298l21.213-21.213l21.299,21.298L298.115,225.543z M340.711,268.14l-21.298-21.299l21.213-21.213l21.298,21.299
      L340.711,268.14z" />
  </svg>
);

function InviteSection() {
  const [pro, setPro] = React.useState(false);
  const [status, setStatus] = React.useState('idle'); // idle | busy | done | error
  const [message, setMessage] = React.useState('');

  React.useEffect(() => {
    let live = true;
    fetchSubscriptionStatus().then(s => { if (live && s) setPro(s.pro); });
    return () => { live = false; };
  }, []);

  async function invite() {
    if (status === 'busy') return;
    setStatus('busy'); setMessage('');
    try {
      const response = await fetch('/api/platform-invite', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({ action: 'create' }),
      });
      const data = await response.json();
      if (!response.ok || !data?.ok || !data.code) throw new Error(data?.error || 'No se pudo crear la invitación.');
      const link = `${location.origin}${location.pathname}?invite=${data.code}`;
      try { await navigator.clipboard.writeText(link); setMessage('Enlace copiado · válido por 5 días'); }
      catch { setMessage(link); }
      setStatus('done');
      window.setTimeout(() => setStatus('idle'), 4000);
    } catch (e) {
      setMessage(e.message || 'No se pudo crear la invitación.');
      setStatus('error');
    }
  }

  if (!pro) return null;
  return (
    <section id="d5FirstScreenInvite" className="v-calendar-example v-invite-example" aria-label="Invitar a un amigo">
      <div className="v-calendar-example__intro">
        <span className="v-calendar-example__eyebrow">Invitar</span>
        <p aria-live="polite">Comparte 5 días de acceso propio con un amigo o hermano, sin compartir tu cuenta.</p>
      </div>
      <button type="button" className="v-invite-button" onClick={invite} disabled={status === 'busy'} aria-label="Crear enlace de invitación de 5 días">
        {InviteIcon}
        <span>{status === 'busy' ? 'Creando…' : 'Invitar (5 días)'}</span>
      </button>
      {message && <p className="v-invite-status" role="status" data-error={status === 'error' ? '' : undefined}>{message}</p>}
    </section>
  );
}

/** Keeps one failing panel (calendar, activity, invite) from emptying the whole first-screen menu. */
class PanelBoundary extends React.Component {
  constructor(props) { super(props); this.state = { failed: false }; }
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error) { try { console.warn('[first-screen] panel failed:', error?.message || error); } catch { /* ignore */ } }
  render() { return this.state.failed ? null : this.props.children; }
}

function FirstScreenMenuStack() {
  // Sección abierta del Centro de información; también se abre con un enlace directo (#info-cuenta…, ver INFO_SECTIONS).
  const [section, setSection] = React.useState(() => isInfoSection(window.location.hash.slice(1)) ? window.location.hash.slice(1) : null);
  const closeInfo = React.useCallback(() => {
    setSection(null);
    try { if (isInfoSection(window.location.hash.slice(1))) history.replaceState(history.state, '', location.pathname + location.search); } catch (_) {}
  }, []);
  const selectSection = React.useCallback(value => { setSection(value); navigate(value, null); }, []);
  const [compact, setCompact] = React.useState(() => window.matchMedia('(max-width: 1179px)').matches);
  React.useEffect(() => {
    const media = window.matchMedia('(max-width: 1179px)');
    const update = () => setCompact(media.matches);
    media.addEventListener('change', update);
    update();
    return () => media.removeEventListener('change', update);
  }, []);
  return (
    <div className="first-screen-menu-stack">
      <BranchedMenu
        items={items}
        defaultOpen={compact ? [] : [0]}
        defaultActive="info-start"
        onSelect={(value, item) => { navigate(value, item); if (isInfoSection(value)) setSection(value); }}
        color="#0a0a0a"
        accentColor="#0a0a0a"
        lineColor="#0a0a0a"
        width={240}
        rowHeight={compact ? 44 : 36}
        indent={40}
        trunk={14}
        radius={10}
        lineWidth={1.5}
        fontSize={14}
        drawDuration={400}
        foldDuration={300}
      />
      <PanelBoundary><CalendarExample /></PanelBoundary>
      <PanelBoundary><PlatformActivity /></PanelBoundary>
      <PanelBoundary><PlatformJournal /></PanelBoundary>
      <PanelBoundary><InviteSection /></PanelBoundary>
      <PanelBoundary><InfoCenter section={section} onSection={selectSection} onClose={closeInfo} /></PanelBoundary>
    </div>
  );
}


function mountBranchedMenu() {
  const node = document.getElementById('d5FirstBranchedMenuMount');
  if (!node || node.dataset.reactMounted === 'true') return Boolean(node);

  const root = createRoot(node);
  root.render(<FirstScreenMenuStack />);

  node.dataset.reactMounted = 'true';
  window.HashcodFirstScreenBranchedMenu = Object.freeze({
    mounted: true,
    version: '20261128-shogi1'
  });
  return true;
}

// A friend/sibling opening an invite link (?invite=CODE): redeems it once, strips the code from the
// URL either way (so refreshing or sharing the bar never re-sends it), and reloads on success so every
// part of the app — tools gating, the badge — picks up the new 5-day guest cookie from a clean request.
async function redeemInviteFromUrl() {
  const url = new URL(window.location.href);
  const code = url.searchParams.get('invite');
  if (!code) return;
  url.searchParams.delete('invite');
  const cleanUrl = url.pathname + url.search + url.hash;
  try {
    const response = await fetch('/api/platform-invite', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({ action: 'redeem', code }),
    });
    const data = await response.json().catch(() => null);
    history.replaceState(history.state, '', cleanUrl);
    if (response.ok && data?.ok) window.location.reload();
  } catch {
    history.replaceState(history.state, '', cleanUrl);
  }
}

// QR de cuenta debajo del panel del puntero: ese panel lo crea components/keyboard-mouse.js (otro script); se espera a que exista y
// se añade al final, debajo del botón de Hashcod Cloud, así se mueve y se oculta con él.
function mountAccountQr() {
  const attach = () => {
    const pad = document.getElementById('hashcodKeyMouse');
    if (!pad) return false;
    if (document.getElementById('hashcodAccountQrMount')) return true;
    const host = document.createElement('div');
    host.id = 'hashcodAccountQrMount';
    pad.appendChild(host);
    createRoot(host).render(<PanelBoundary><AccountQrCard /></PanelBoundary>);
    return true;
  };
  if (attach()) return;
  const wait = new MutationObserver(() => { if (attach()) wait.disconnect(); });
  wait.observe(document.body, { childList: true });
}

// Shogi al entrar (shogi/ShogiGate.jsx, docs/SHOGI.md): su raíz cuelga de <html>, no de <body>, para quedar por encima de todo y para
// que dejar la plataforma inerte mientras está abierto no la afecte a ella.
function mountShogi() {
  if (document.getElementById('hashcodShogiMount')) return;
  const host = document.createElement('div');
  host.id = 'hashcodShogiMount';
  document.documentElement.appendChild(host);
  createRoot(host).render(<PanelBoundary><ShogiGate /></PanelBoundary>);
}

function mountFirstScreenReactIslands() {
  mountBranchedMenu();
  mountAccountQr();
  mountShogi();
  redeemInviteFromUrl();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mountFirstScreenReactIslands, { once: true });
} else {
  mountFirstScreenReactIslands();
}
