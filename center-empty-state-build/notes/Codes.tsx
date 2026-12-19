// Página «Códigos»: cada código que da Hashcod Send se guarda aquí solo. Cifras, un gráfico de barras de los últimos 14 días
// (estilo de Bklit UI: barras redondeadas, rejilla tenue, valor al pasar el puntero, crecimiento al entrar sin animar si el
// sistema pide menos movimiento) y la tabla con copiar y quitar de la lista. Solo el servidor agrega códigos.
import { useMemo, useState } from 'react';
import { codesPerDay, formatBytes, relTime } from './blocks';
import { CheckIcon, CopyIcon, KeyIcon, LockIcon } from './icons';
import { FilePill } from './motion';
import type { CodeRow } from './types';
import { codeState } from './workspace';

function Bars({ data }: { data: Array<{ day: number; count: number }> }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.map(d => d.count));
  const ticks = max <= 4 ? Array.from({ length: max + 1 }, (_, i) => i) : [0, Math.round(max / 2), max];
  const W = 560, H = 160, pad = { l: 28, r: 8, t: 12, b: 26 };
  const bw = (W - pad.l - pad.r) / data.length;
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  const fmt = (ms: number) => new Date(ms).toLocaleDateString('es', { day: 'numeric', month: 'short' });
  const total = data.reduce((n, d) => n + d.count, 0);
  return (
    <figure className="hnt-bars">
      <figcaption><strong>{total}</strong> códigos en los últimos {data.length} días</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Códigos por día: ${data.map(d => `${fmt(d.day)} ${d.count}`).join(', ')}`} onMouseLeave={() => setHover(null)}>
        {ticks.map(t => (
          <g key={t} className="hnt-bars-grid">
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} />
            <text x={pad.l - 8} y={y(t) + 4} textAnchor="end">{t}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const h = Math.max(d.count ? 3 : 0, H - pad.b - y(d.count));
          const x = pad.l + i * bw + bw * 0.18;
          return (
            <g key={d.day} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={0} aria-label={`${fmt(d.day)}: ${d.count}`}>
              <rect className="hnt-bars-hit" x={pad.l + i * bw} y={pad.t} width={bw} height={H - pad.t - pad.b} />
              <rect className={`hnt-bars-bar ${hover === i ? 'is-hover' : ''}`} x={x} y={H - pad.b - h} width={bw * 0.64} height={h} rx="3"
                style={{ animationDelay: `${i * 24}ms` }} />
              {i % 2 === 0 || data.length <= 7 ? <text className="hnt-bars-x" x={pad.l + i * bw + bw / 2} y={H - 8} textAnchor="middle">{new Date(d.day).getDate()}</text> : null}
            </g>
          );
        })}
        {hover !== null ? (
          <g className="hnt-bars-tip" transform={`translate(${Math.min(W - 110, Math.max(pad.l, pad.l + hover * bw + bw / 2 - 50))} ${Math.max(0, y(data[hover].count) - 34)})`}>
            <rect width="100" height="26" rx="6" />
            <text x="50" y="17" textAnchor="middle">{fmt(data[hover].day)} · {data[hover].count}</text>
          </g>
        ) : null}
      </svg>
    </figure>
  );
}

export function Codes({ codes, onRemove }: { codes: readonly CodeRow[]; onRemove: (code: string) => Promise<void> }) {
  const [copied, setCopied] = useState('');
  const [gone, setGone] = useState<Set<string>>(new Set());
  const rows = useMemo(() => codes.filter(c => !gone.has(c.code)).slice().sort((a, b) => b.created - a.created), [codes, gone]);
  const now = Date.now();
  const active = rows.filter(c => codeState(c, now).active).length;
  const bytes = rows.reduce((n, c) => n + (c.bytes || 0), 0);
  const files = rows.reduce((n, c) => n + (c.count || 0), 0);
  const series = useMemo(() => codesPerDay(rows.map(c => c.created), 14), [rows]);
  const copy = async (code: string) => {
    try { await navigator.clipboard.writeText(code); setCopied(code); setTimeout(() => setCopied(c => (c === code ? '' : c)), 1600); } catch { /* sin permiso */ }
  };
  return (
    <section className="hnt-codes" aria-label="Tus códigos de Hashcod Send">
      <div className="hnt-codes-stats">
        <div><span>Códigos</span><strong>{rows.length}</strong></div>
        <div><span>Activos</span><strong>{active}</strong></div>
        <div><span>Archivos</span><strong>{files}</strong></div>
        <div><span>Tamaño total</span><strong>{formatBytes(bytes)}</strong></div>
      </div>
      <Bars data={series} />
      {rows.length === 0 ? (
        <div className="hnt-empty">
          <span className="hnt-empty-icon" aria-hidden="true"><KeyIcon /></span>
          <strong>Aún no hay códigos</strong>
          <p>Cuando subas archivos con Hashcod Send, el código se copia solo y aparece aquí. <LockIcon /> Solo tu cuenta lo ve.</p>
        </div>
      ) : (
        <div className="hnt-table-wrap">
          <table className="hnt-table hnt-codes-table">
            <thead><tr><th>Código</th><th>Archivos</th><th>Tamaño</th><th>Creado</th><th>Estado</th><th><span className="hnt-sr">Acciones</span></th></tr></thead>
            <tbody>
              {rows.map(c => {
                const st = codeState(c, now);
                return (
                  <tr key={c.code}>
                    <td data-label="Código">
                      <button type="button" className="hnt-code-chip" onClick={() => void copy(c.code)} aria-label={`Copiar el código ${c.code}`}>
                        <code>{c.code}</code>{copied === c.code ? <CheckIcon /> : <CopyIcon />}
                      </button>
                    </td>
                    <td data-label="Archivos" className="hnt-codes-names" title={(c.names ?? []).join(', ')}>{c.names?.length ? c.names.join(', ') : `${c.count} archivo${c.count === 1 ? '' : 's'}`}</td>
                    <td data-label="Tamaño">{formatBytes(c.bytes)}</td>
                    <td data-label="Creado">{relTime(c.created, now)}</td>
                    <td data-label="Estado"><span className={`hnt-badge ${st.active ? 'is-ok' : 'is-off'}`}>{st.label}</span></td>
                    <td data-label="">
                      <FilePill name={c.code} deleteLabel="Quitar de la lista" onDelete={() => onRemove(c.code)} onGone={() => setGone(g => new Set(g).add(c.code))} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
