import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

// Negocio > Constancias > Resumen. Stat tiles + single-series bar charts (one validated hue, no legend: the title
// names the series), hover/focus tooltips and a table view for every chart. Tokenization requests by status come
// from the private requests area (first page) and degrade to a calm note if it is not available.
const STATUS = { pending: 'Pendiente', in_progress: 'En curso', delayed: 'Retrasada', awaiting_payment: 'Falta de pago', completed: 'Completada',
  under_review: 'En revisión', certified: 'Certificada', rejected: 'Rechazada' };
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const fmt = n => Number(n || 0).toLocaleString('es');
const monthLabel = key => { const [y, m] = key.split('-'); return `${MONTHS[Number(m) - 1]} ${y.slice(2)}`; };
const dayLabel = key => { const [, m, d] = key.split('-'); return `${Number(d)} ${MONTHS[Number(m) - 1]}`; };

// durations in plain Spanish: «< 1 min», «25 min», «36 h», «2,5 días»
const duration = sec => { if (sec == null) return '—'; if (sec < 60) return '< 1 min'; if (sec < 3600) return `${Math.round(sec / 60)} min`; const h = sec / 3600; return h < 48 ? `${h < 10 ? h.toLocaleString('es', { maximumFractionDigits: 1 }) : Math.round(h)} h` : `${(h / 24).toLocaleString('es', { maximumFractionDigits: 1 })} días`; };

// CSV for Excel in Spanish: «;» separator, CRLF, UTF-8 BOM (so accents survive), fields quoted when needed.
// Built and downloaded in the browser: nothing is uploaded.
// numbers stay numbers; any text that starts like a formula (= + - @ tab CR) is neutralized with a leading quote (OWASP)
const csvField = v => { if (typeof v === 'number') return String(v); let t = String(v ?? ''); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return /[;"\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
export function toCsv(head, rows) { return '\uFEFF' + [head, ...rows].map(r => r.map(csvField).join(';')).join('\r\n') + '\r\n'; }
function downloadCsv(file, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = file; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function niceMax(v) { if (v <= 4) return 4; const p = 10 ** Math.floor(Math.log10(v)); const n = v / p; return (n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; }

/** Vertical columns: 4px rounded cap, square base, <=24px thick, recessive grid, value on hover/focus. */
function useWidth(ref, fallback = 640) {
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(260, Math.round(entry.contentRect.width))));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

function Columns({ id, title, data, labelEvery = 1, describe, csv }: { id: string; title: React.ReactNode; data: any[]; labelEvery?: number; describe?: any; csv?: any }) {
  const [active, setActive] = useState(null), [table, setTable] = useState(false);
  const box = useRef(null), W = useWidth(box), H = 220, pad = { l: 36, r: 8, t: 12, b: 28 };
  const every = Math.max(labelEvery, Math.ceil(data.length / Math.max(1, Math.floor((W - 44) / 46))));
  const max = niceMax(Math.max(1, ...data.map(d => d.value)));
  const band = (W - pad.l - pad.r) / data.length, bar = Math.min(24, band * 0.62);
  const y = v => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  const ticks = [0, max / 2, max];
  const total = data.reduce((a, d) => a + d.value, 0);
  const tip = active === null ? null : data[active];
  return <figure className="hss-chart" aria-labelledby={`${id}-t`}>
    <figcaption><b id={`${id}-t`}>{title}</b><span>{fmt(total)} en total</span>
      <span className="hss-actions">{csv && <button type="button" className="hss-toggle" aria-label={`Exportar CSV: ${title}`} onClick={() => downloadCsv(csv.file, toCsv(csv.head, data.map(csv.row)))}>Exportar CSV</button>}
        <button type="button" className="hss-toggle" aria-pressed={table} onClick={() => setTable(v => !v)}>{table ? 'Ver gráfico' : 'Ver tabla'}</button></span></figcaption>
    {table && <div className="hss-table-wrap"><table className="hss-table"><thead><tr><th scope="col">Periodo</th><th scope="col">Cantidad</th></tr></thead>
      <tbody>{data.map(d => <tr key={d.key}><td>{d.long}</td><td>{fmt(d.value)}{describe ? <small> {describe(d)}</small> : null}</td></tr>)}</tbody></table></div>}
    <div className="hss-plot" ref={box} hidden={table} onMouseLeave={() => setActive(null)}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}: ${data.map(d => `${d.long} ${d.value}`).join(', ')}`}>
        {ticks.map(t => <g key={t}><line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="hss-grid" />
          <text x={pad.l - 6} y={y(t)} className="hss-axis" textAnchor="end" dominantBaseline="middle">{fmt(t)}</text></g>)}
        {data.map((d, i) => {
          const x = pad.l + band * i + (band - bar) / 2, top = y(d.value), h = y(0) - top, r = Math.min(4, h);
          const path = h <= 0 ? '' : `M${x},${y(0)} V${top + r} Q${x},${top} ${x + r},${top} H${x + bar - r} Q${x + bar},${top} ${x + bar},${top + r} V${y(0)} Z`;
          return <g key={d.key}>
            {path && <path d={path} className={`hss-bar${active === i ? ' is-active' : ''}`} />}
            <rect x={pad.l + band * i} y={pad.t} width={band} height={H - pad.t - pad.b} fill="transparent" tabIndex={0} role="button"
              aria-label={`${d.long}: ${d.value}`} onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)} onBlur={() => setActive(null)} />
            {i % every === 0 && <text x={pad.l + band * i + band / 2} y={H - 8} className="hss-axis" textAnchor="middle">{d.short}</text>}
          </g>;
        })}
      </svg>
      {tip && <div className="hss-tip" role="status" style={{ left: `${((pad.l + band * active + band / 2) / W) * 100}%` }}>
        <b>{tip.long}</b><span>{fmt(tip.value)}</span>{describe && <small>{describe(tip)}</small>}</div>}
    </div>
  </figure>;
}

/** Horizontal bars for categories (sorted, one hue, value at the tip). */
function Bars({ title, rows, note }) {
  const max = Math.max(1, ...rows.map(r => r.value));
  return <figure className="hss-chart"><figcaption><b>{title}</b>{note && <span>{note}</span>}</figcaption>
    {rows.length === 0 ? <p className="htk-muted hss-empty">Sin datos todavía.</p>
      : <ul className="hss-hbars">{rows.map(r => <li key={r.key}><span className="hss-hlabel">{r.label}</span>
        <span className="hss-htrack" aria-hidden="true"><span className="hss-hbar" style={{ width: `${Math.max(2, (r.value / max) * 100)}%` }} /></span>
        <span className="hss-hvalue">{fmt(r.value)}</span></li>)}</ul>}
  </figure>;
}

function Tile({ label, value, sub, tone }: { label: React.ReactNode; value: React.ReactNode; sub?: React.ReactNode; tone?: string }) {
  return <div className={`hss-tile${tone ? ` hss-tile--${tone}` : ''}`}><span>{label}</span><b>{value}</b>{sub && <small>{sub}</small>}</div>;
}

async function tokenizationRows() {
  const post = body => fetch('/api/hashcod-tokenization', { method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify(body) }).then(r => r.json()).catch(() => ({}));
  const open = await post({ action: 'open' });
  if (!open.ok || open.open === false) return null;
  const list = await post({ action: 'list', offset: 0 });
  return list.ok ? { rows: list.requests || [], more: !!list.hasMore } : null;
}

export default function SealSummary() {
  const [data, setData] = useState(null), [error, setError] = useState(''), [requests, setRequests] = useState(undefined);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const load = useCallback(async () => {
    setError('');
    const response = await fetch('/api/constancia/summary', { credentials: 'same-origin', cache: 'no-store' }).catch(() => null);
    const json = response ? await response.json().catch(() => ({})) : {};
    if (!alive.current) return;
    if (json.ok) setData(json); else setError(response?.status === 403 ? 'Tu sesión de administrador terminó.' : 'No se pudo cargar el resumen.');
    const tok = await tokenizationRows();
    if (alive.current) setRequests(tok);
  }, []);
  useEffect(() => { load(); }, [load]);

  const months = useMemo(() => (data?.constancias.perMonth || []).map(m => ({ key: m.month, value: m.count, short: monthLabel(m.month), long: monthLabel(m.month) })), [data]);
  const days = useMemo(() => (data?.verifications.perDay || []).map(d => ({ key: d.day, value: d.total, short: dayLabel(d.day), long: dayLabel(d.day), parts: d })), [data]);
  const weeks = useMemo(() => (data?.requests?.perWeek || []).map(w => ({ key: w.week, value: w.count, short: dayLabel(w.week), long: `Semana del ${dayLabel(w.week)}` })), [data]);
  const kinds = data?.verifications.kinds || {};
  const statusRows = useMemo(() => {
    if (!requests) return [];
    const counts: Record<string, number> = {};
    requests.rows.forEach(r => { counts[r.status || 'pending'] = (counts[r.status || 'pending'] || 0) + 1; });
    return Object.entries(counts).map(([key, value]) => ({ key, value, label: STATUS[key] || key })).sort((a, b) => b.value - a.value);
  }, [requests]);

  if (error) return <div className="hst-body"><p className="htk-notice htk-notice--warn" role="alert">{error}</p><button type="button" className="htk-button" onClick={load}>Reintentar</button></div>;
  if (!data) return <div className="hst-body"><p className="htk-muted" role="status">Calculando el resumen…</p></div>;
  const stamp = String(data.generatedAt).slice(0, 10);   // UTC date of the data, for the CSV file names
  const c = data.constancias, w = data.webhooks, pct = c.total ? Math.round((c.aiProvenance / c.total) * 100) : 0;
  const verif30 = days.reduce((a, d) => a + d.value, 0);
  return <div className="hst-body hss">
    <div className="hss-tiles">
      <Tile label="Constancias emitidas" value={fmt(c.total)} sub={`${fmt(c.vigentes)} vigentes`} />
      <Tile label="Con procedencia de IA" value={`${pct} %`} sub={`${fmt(c.aiProvenance)} de ${fmt(c.total)} · ${fmt(c.aiUsed)} declaran uso de IA`} />
      <Tile label="Revocadas" value={fmt(c.revoked)} tone={c.revoked ? 'warn' : ''} />
      <Tile label="Verificaciones públicas" value={fmt(verif30)} sub="últimos 30 días" />
      <Tile label="Webhooks entregados" value={fmt(w.delivered)} sub={`${fmt(w.failed)} fallidos · ${fmt(w.pending)} reintentando · 30 días`} tone={w.failed ? 'warn' : ''} />
    </div>
    {data.requests && <section className="hss-section" aria-labelledby="hss-req-t">
      <h3 id="hss-req-t">Solicitudes de las cuentas</h3>
      {data.requests.total === 0 ? <p className="htk-muted hss-empty">Aún no hay solicitudes. Cuando una cuenta pida una constancia desde «Mis constancias», verás aquí la cola, el tiempo hasta emitir y las semanas con más demanda.</p> : <>
        <div className="hss-tiles">
          <Tile label="Pendientes" value={fmt(data.requests.pending)} sub={data.requests.pending ? 'por revisar en la pestaña Solicitudes' : 'cola al día'} tone={data.requests.pending ? 'warn' : ''} />
          <Tile label="Más antigua sin revisar" value={data.requests.oldestPendingAt ? duration(Math.max(0, Date.parse(data.generatedAt) / 1000 - data.requests.oldestPendingAt)) : '—'}
            sub={data.requests.oldestPendingAt ? `desde el ${new Date(data.requests.oldestPendingAt * 1000).toLocaleDateString('es', { day: 'numeric', month: 'short' })}` : 'ninguna esperando'}
            tone={data.requests.oldestPendingAt && Date.parse(data.generatedAt) / 1000 - data.requests.oldestPendingAt > 172800 ? 'warn' : ''} />
          <Tile label="Tiempo medio hasta emitir" value={duration(data.requests.avgSecondsToIssue)} sub="últimos 90 días" />
          <Tile label="Este mes" value={fmt(data.requests.issuedThisMonth)} sub={`emitidas · ${fmt(data.requests.rejectedThisMonth)} rechazadas`} />
        </div>
        <Columns id="hss-weeks" title="Solicitudes recibidas por semana (8 semanas)" data={weeks} labelEvery={1}
          csv={{ file: `hashcod-solicitudes-por-semana-${stamp}.csv`, head: ['Semana (lunes, UTC)', 'Solicitudes recibidas'], row: d => [d.key, d.value] }} />
      </>}
    </section>}
    <Columns id="hss-months" title="Constancias emitidas por mes" data={months} labelEvery={1}
      csv={{ file: `hashcod-constancias-por-mes-${stamp}.csv`, head: ['Mes (UTC)', 'Constancias emitidas'], row: d => [d.key, d.value] }} />
    <Columns id="hss-days" title="Verificaciones públicas por día (30 días)" data={days} labelEvery={5}
      describe={d => Object.entries(kinds).map(([k, label]) => `${label}: ${fmt(d.parts[k])}`).join(' · ')}
      csv={{ file: `hashcod-verificaciones-por-dia-${stamp}.csv`, head: ['Día (UTC)', 'Total', ...Object.values(kinds)], row: d => [d.key, d.value, ...Object.keys(kinds).map(k => d.parts[k] || 0)] }} />
    {requests === undefined ? <p className="htk-muted" role="status">Cargando solicitudes de tokenización…</p>
      : requests === null ? <p className="htk-muted hss-empty">Las solicitudes de tokenización no están disponibles ahora (área privada sin abrir).</p>
      : <Bars title="Solicitudes de tokenización por estado" rows={statusRows} note={requests.more ? 'últimas 50' : `${fmt(requests.rows.length)} en total`} />}
    <p className="htk-muted hss-foot">Datos en UTC, calculados {new Date(data.generatedAt).toLocaleString('es')}. Las verificaciones públicas solo cuentan día y tipo: sin IP ni números consultados.</p>
  </div>;
}
