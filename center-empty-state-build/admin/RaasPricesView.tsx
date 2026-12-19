import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { raasEntryPriceNote } from '../raas-prices';
import { fetchWithActionProof } from './adminPasskey';
import './raas-spend.css';
import './raas-prices.css';

// Negocio > Precios RaaS: el precio por uso de cada herramienta (GET/POST /api/admin/raas-prices, platform-raas-lib.php raasSetPrice).
// Un precio nuevo rige desde que se guarda: lo ya usado se queda con el precio que tenía (cada uso se cuenta con su precio).
// Con la doble entrada armada, la llave de hardware se pide una sola vez por sesión del admin: el primer cambio la confirma y los
// siguientes ya no la piden (cookie de permiso del servidor, admin-passkey-lib.php ADMIN_GRANT_ACTIONS). Diseño: la lista editable en línea (campo con
// prefijo de moneda que muestra Guardar solo cuando cambia) y el historial siguen los patrones de tabla editable y registro de
// actividad de Watermelon UI (MIT) y Beautiful UI, con los tokens del panel (admin.css) y el lenguaje de Gasto RaaS (raas-spend.css).

const money = n => `US$${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dateText = s => (s ? new Date(s * 1000).toLocaleString('es', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
const GROUPS = [['all', 'Todas'], ['gitbook', 'Gitbook'], ['toolbar', 'Barra de herramientas'], ['server', 'Cobros del servidor']];
const UNIT = { uso: 'por uso', certificado: 'por certificado' };
const parse = text => { const t = String(text).trim().replace(/^US\$/i, '').replace(',', '.'); return /^\d{1,3}(\.\d{0,2})?$/.test(t) ? Number(t) : NaN; };

const SearchIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></svg>;
const KeyIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><circle cx="7.5" cy="15.5" r="3.5" /><path d="M10 13l9-9M16 7l2 2M14 9l2 2" /></svg>;
const timeText = s => new Date(s * 1000).toLocaleString('es', { weekday: 'short', hour: 'numeric', minute: '2-digit' });

/** Si la llave se pedirá (una vez) o ya está confirmada en esta sesión. Nada cuando el panel no usa llave. */
function KeyNote({ data }) {
  if (data.grantedUntil) return <p className="hrp-keynote" data-state="granted" role="status" data-testid="price-key">
    <KeyIcon /><span><strong>Llave confirmada.</strong> Cambias precios sin volver a confirmarla hasta el {timeText(data.grantedUntil)} o hasta que cierres la sesión del admin.</span></p>;
  if (data.keyRequired) return <p className="hrp-keynote" role="status" data-testid="price-key">
    <KeyIcon /><span><strong>Tu llave se pide una sola vez.</strong> Al guardar el primer precio; después cambias los que quieras sin que vuelva a salir en esta sesión.</span></p>;
  return null;
}
const RefreshIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M21 12a9 9 0 11-3-6.7M21 3v6h-6" /></svg>;

function usePrices() {
  const [state, setState] = useState({ status: 'loading', data: null, error: '' });
  const load = useCallback(async () => {
    setState(s => ({ ...s, status: s.data ? 'refreshing' : 'loading', error: '' }));
    try {
      const response = await fetch('/api/admin/raas-prices', { credentials: 'same-origin', cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (response.status === 403 && !data.error) { window.location.assign('/'); return; }
      if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudieron leer los precios.');
      setState({ status: 'ok', data, error: '' });
    } catch (e) { setState(s => ({ ...s, status: 'error', error: e?.message || 'No se pudieron leer los precios.' })); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const replace = useCallback(data => setState({ status: 'ok', data, error: '' }), []);
  return [state, load, replace] as const;
}

function PriceRow({ t, max, index, onSaved }) {
  const reduce = useReducedMotion();
  const id = useId();
  const unit = t.unit === 'entrada' ? raasEntryPriceNote(t) : UNIT[t.unit];
  const [text, setText] = useState(t.price.toFixed(2));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  useEffect(() => { setText(t.price.toFixed(2)); }, [t.price]);
  const value = parse(text);
  const dirty = Number.isFinite(value) ? Math.round(value * 100) !== Math.round(t.price * 100) : text.trim() !== t.price.toFixed(2);
  const save = async usd => {
    setBusy(true); setError(''); setDone('');
    try {
      const response = await fetchWithActionProof('/api/admin/raas-prices', { key: t.key, usd }, 'raas-price', t.key);
      const data = await response.json().catch(() => ({}));
      if (response.status === 403 && !data.error) { window.location.assign('/'); return; }
      if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo guardar el precio.');
      onSaved(data);
      setDone(usd === null ? `De vuelta a ${money(t.default)}.` : `Ahora ${money(data.price)} ${unit}.`);
    } catch (e) { setError(e?.message || 'No se pudo guardar el precio.'); } finally { setBusy(false); }
  };
  const submit = e => {
    e.preventDefault();
    if (!dirty || busy) return;
    if (!(value >= 0 && value <= max)) { setError(`Escribe un precio entre US$0.00 y ${money(max)}, con hasta dos decimales.`); return; }
    save(Math.round(value * 100) / 100);
  };
  return <motion.li className="hrp-row" data-testid="price-row" data-key={t.key} data-changed={t.changed ? 'true' : undefined}
    initial={reduce || index > 14 ? false : { opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: reduce ? 0 : Math.min(index, 14) * 0.02, duration: 0.18 }}>
    <div className="hrp-name">
      <strong id={`${id}-n`}>{t.label}</strong>
      <small id={`${id}-unit`}>{unit}{t.changed ? <> · de partida {money(t.default)}{t.changedAt ? ` · cambiado el ${dateText(t.changedAt)}` : ''}</> : ' · precio de partida'}</small>
    </div>
    <form className="hrp-edit" onSubmit={submit} noValidate>
      <label className="hrp-money" data-dirty={dirty ? 'true' : undefined} data-invalid={error ? 'true' : undefined}>
        <span aria-hidden="true">US$</span>
        <input inputMode="decimal" autoComplete="off" value={text} disabled={busy} aria-labelledby={`${id}-n`} aria-describedby={`${id}-unit ${id}-s`}
          aria-invalid={error ? 'true' : undefined} onChange={e => { setText(e.target.value); setError(''); setDone(''); }}
          onKeyDown={e => { if (e.key === 'Escape' && dirty) { e.preventDefault(); setText(t.price.toFixed(2)); setError(''); } }} data-testid="price-input" />
      </label>
      {dirty
        ? <button type="submit" className="hadm-btn hadm-btn--danger hrp-save" disabled={busy} data-testid="price-save">{busy ? 'Guardando…' : 'Guardar'}</button>
        : t.changed
          ? <button type="button" className="hadm-link hrp-reset" disabled={busy} onClick={() => save(null)} data-testid="price-reset">{busy ? 'Guardando…' : 'Restablecer'}</button>
          : <span className="hrp-spacer" aria-hidden="true" />}
    </form>
    <p id={`${id}-s`} className="hrp-status" role={error ? 'alert' : 'status'} data-tone={error ? 'bad' : 'ok'}>{error || done}</p>
  </motion.li>;
}

export default function RaasPricesView() {
  const [state, load, replace] = usePrices();
  const id = useId();
  const [group, setGroup] = useState('all');
  const [query, setQuery] = useState('');
  const data = state.data;
  const tools = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    return data.tools.filter(t => (group === 'all' || t.group === group) && (!q || t.label.toLowerCase().includes(q)));
  }, [data, group, query]);
  const perUse = data ? data.tools.filter(t => t.unit === 'uso') : [];
  const range = perUse.length ? [Math.min(...perUse.map(t => t.price)), Math.max(...perUse.map(t => t.price))] : [0, 0];
  const busy = state.status === 'loading' || state.status === 'refreshing';

  return <div className="hrs hrp">
    <section className="hadm-card hrs-card" aria-labelledby={`${id}-title`} aria-busy={busy}>
      <header className="hrs-head">
        <div>
          <h2 id={`${id}-title`}>Precios RaaS</h2>
          <p className="hadm-note">Lo que cuesta cada herramienta. Un precio nuevo rige desde que lo guardas: lo que ya se usó se cobra al precio que tenía. El cliente ve el precio nuevo en la página de pago.</p>
        </div>
        <div className="hrs-tools-bar">
          <button type="button" className="hadm-icon-btn" aria-label="Actualizar los precios" title="Actualizar" onClick={load} disabled={busy}><RefreshIcon /></button>
        </div>
      </header>

      {state.status === 'error' && <p className="hadm-error-text hrs-pad" role="alert">{state.error} <button type="button" className="hadm-link" onClick={load}>Reintentar</button></p>}
      {state.status === 'loading' && <div className="hrs-kpis" aria-hidden="true">{[0, 1, 2].map(i => <div key={i} className="hrs-kpi hrs-skeleton" />)}</div>}

      {data && <>
        <KeyNote data={data} />
        <dl className="hrs-kpis hrp-kpis">
          <div className="hrs-kpi hrs-kpi--main"><dt>Por uso</dt><dd data-testid="price-range">{money(range[0])}–{money(range[1])}</dd></div>
          <div className="hrs-kpi"><dt>Cambiados</dt><dd>{data.tools.filter(t => t.changed).length}<small> de {data.tools.length}</small></dd></div>
          <div className="hrs-kpi"><dt>Tope por uso</dt><dd>{money(data.max)}</dd></div>
        </dl>

        <div className="hrs-filter">
          <div className="hrs-seg" role="group" aria-label="Qué herramientas mostrar">
            {GROUPS.map(([g, label]) => <button key={g} type="button" aria-pressed={group === g} onClick={() => setGroup(g)}>{label} <span>{g === 'all' ? data.tools.length : data.tools.filter(t => t.group === g).length}</span></button>)}
          </div>
          <label className="hadm-search" htmlFor={`${id}-q`}><SearchIcon /><input id={`${id}-q`} type="search" placeholder="Buscar herramienta" value={query} autoComplete="off" onChange={e => setQuery(e.target.value)} /></label>
        </div>

        {tools.length === 0
          ? <p className="hadm-note hrs-pad hrs-empty">Ninguna herramienta coincide con la búsqueda.</p>
          : <ul className="hrp-list" aria-label="Precio de cada herramienta">{tools.map((t, i) => <PriceRow key={t.key} t={t} max={data.max} index={i} onSaved={replace} />)}</ul>}

        <section className="hrp-log" aria-labelledby={`${id}-log`}>
          <h3 id={`${id}-log`}>Últimos cambios</h3>
          {data.log.length === 0
            ? <p className="hadm-note">Todavía no se ha cambiado ningún precio: rigen los de partida.</p>
            : <ol data-testid="price-log">{data.log.map((c, i) => <li key={`${c.key}-${c.at}-${i}`}>
                <span><strong>{c.label}</strong><small>{dateText(c.at)}</small></span>
                <span className="hrp-delta" data-dir={c.to > c.from ? 'up' : 'down'}>{money(c.from)} <span aria-hidden="true">→</span><span className="hadm-sr"> a </span> {money(c.to)}</span>
              </li>)}</ol>}
        </section>
      </>}
    </section>
  </div>;
}
