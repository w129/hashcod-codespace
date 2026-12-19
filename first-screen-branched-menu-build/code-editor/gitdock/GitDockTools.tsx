// Pestañas de GitDock que consultan la bóveda: búsqueda BM25 con facetas, skills (SKILL.md), contexto para agentes con tope de
// tokens, y resumen + actividad. Los cálculos los hace el servidor con la lógica de gitdock (gitdock-engine.php).
// Resultados con barra de relevancia y facetas como chips, al estilo de las listas de búsqueda de Watermelon UI; estados vacío,
// cargando y error como en Beautiful UI.
import React from 'react';
import { call } from './api.mjs';
import { MODES, catLabel, modeLabel, privacyLabel, reasonText, gateLabel, ago, kb, num, CopyButton, download, GateChip, Lock, Marked } from './shared';

function useQuery(fn, deps) {
  const [s, setS] = React.useState<any>({ status: 'idle' });
  React.useEffect(() => {
    let live = true;
    const t = setTimeout(async () => {
      const p = fn(); if (!p) { setS({ status: 'idle' }); return; }
      setS(x => ({ ...x, status: 'loading' }));
      try { const d = await p; if (live) setS({ status: 'ready', data: d }); } catch (e) { if (live) setS({ status: 'error', error: e.message }); }
    }, 280);
    return () => { live = false; clearTimeout(t); };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return s;
}
const Loading = ({ label }) => <div className="hgdw-state" aria-busy="true"><span className="hgd-sr" role="status">{label}</span>{[92, 74, 58].map(w => <span key={w} className="hgd-skel" style={{ width: `${w}%` }} aria-hidden="true" />)}</div>;
const Failed = ({ error }) => <p className="hgd-note" role="alert">{error}</p>;

export function SearchTab({ onPick, version }) {
  const [q, setQ] = React.useState('');
  const [strict, setStrict] = React.useState(false);
  const [f, setF] = React.useState({});
  const s = useQuery(() => (q.trim() || Object.values(f).some(Boolean) ? call({ action: 'search', q, filters: f, mode: strict ? 'strict' : '' }).then(d => d.search) : null), [q, strict, f, version]);
  const toggle = (k, v) => setF(x => ({ ...x, [k]: x[k] === v ? '' : v }));
  const res = s.data, top = res?.hits?.[0]?.score || 1;
  return <div className="hgdw-pane">
    <div className="hgdw-search">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
      <input className="hgdw-search-input" type="search" autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar en títulos, etiquetas y contenido…" aria-label="Buscar en tu bóveda" data-gitdock="search" />
      <label className="hgdw-toggle"><input type="checkbox" checked={strict} onChange={e => setStrict(e.target.checked)} />Solo vigente</label>
    </div>
    {res && <div className="hgdw-facets" aria-label="Filtrar resultados">
      {([['category', 'categories', catLabel], ['language', 'languages', x => x], ['source_repo', 'source_repos', x => x]] as [string, string, (v: string) => string][]).map(([k, fk, lab]) =>
        Object.entries((res.facets[fk] || {}) as Record<string, number>).map(([v, n]) => <button key={k + v} type="button" className={`hgdw-facet${f[k] === v ? ' is-on' : ''}`} aria-pressed={f[k] === v} onClick={() => toggle(k, v)}>{lab(v)} <b>{n}</b></button>))}
    </div>}
    {s.status === 'idle' && <div className="hgdw-empty"><b>Busca en toda tu bóveda</b><p>Ranking BM25 como el de gitdock: cuenta el título doble, las etiquetas y el contenido. Lo sellado se busca solo por su parte pública.</p></div>}
    {s.status === 'loading' && !res && <Loading label="Buscando…" />}
    {s.status === 'error' && <Failed error={s.error} />}
    {res && <>
      <p className="hgdw-count" role="status">{res.total === 0 ? 'Nada coincide.' : `${num(res.total)} ${res.total === 1 ? 'resultado' : 'resultados'}`}{s.status === 'loading' ? ' · actualizando…' : ''}</p>
      <ul className="hgdw-results" data-gitdock="hits">
        {res.hits.map(h => <li key={h.id}><button type="button" className="hgdw-hit" onClick={() => onPick(h.id)}>
          <span className="hgdw-hit-top"><b><Marked text={h.title} terms={res.terms} /></b>{h.score > 0 && <span className="hgdw-score" title={`BM25 ${h.score.toFixed(3)}`}><i style={{ width: `${Math.max(6, (h.score / top) * 100)}%` }} /></span>}</span>
          <span className="hgdw-snip"><Marked text={h.snippet} terms={res.terms} /></span>
          <span className="hgdw-meta">{catLabel(h.category)} · {h.language} · {h.id}{h.sealed && <> · <Lock size={10} /> sellado</>}</span>
        </button></li>)}
      </ul>
    </>}
  </div>;
}

export function SkillsTab({ onOpen, onToast, version }) {
  const s = useQuery(() => call({ action: 'skills' }).then(d => d.skills), [version]);
  const [open, setOpen] = React.useState(null);   // { id, md }
  const [busy, setBusy] = React.useState('');
  const show = async id => {
    if (open?.id === id) { setOpen(null); return; }
    setBusy(id);
    try { const d = await call({ action: 'export-skill', id }); setOpen({ id, md: d.bundle.skill_markdown, name: d.bundle.name }); } catch (e) { onToast?.(e.message); } finally { setBusy(''); }
  };
  if (s.status === 'loading' || s.status === 'idle') return <div className="hgdw-pane"><Loading label="Cargando skills…" /></div>;
  if (s.status === 'error') return <div className="hgdw-pane"><Failed error={s.error} /></div>;
  const list = s.data.skills;
  return <div className="hgdw-pane">
    <div className="hgdw-pane-head"><div><h3>Skills de agente</h3><p>Formato <code>mercury-agent-skills/v1</code>: cada skill sale como un SKILL.md portable para Claude, Cursor u otro agente.</p></div></div>
    {list.length === 0 ? <div className="hgdw-empty"><b>Aún no tienes skills</b><p>Crea un recurso con la categoría «Skill de agente» y aparecerá aquí listo para exportar.</p></div>
      : <ul className="hgdw-cards">{list.map(k => <li key={k.id} className="hgdw-card">
        <div className="hgdw-card-top"><b>{k.name}</b><span className="hgdw-chip">{k.metadata.version}</span>{k.sealed && <span className="hgdw-chip is-lock"><Lock size={10} /> sellado</span>}</div>
        <p>{k.description}</p>
        <span className="hgdw-meta">{k.metadata.author} · {k.language} · {ago(k.updated_at)}</span>
        {k.tags.length > 0 && <span className="hgdw-tags">{k.tags.slice(0, 6).map(t => <span key={t}>#{t}</span>)}</span>}
        <div className="hgdw-card-actions">
          <button type="button" className="hgd-btn" aria-expanded={open?.id === k.id} disabled={busy === k.id} onClick={() => show(k.id)}>{busy === k.id ? 'Preparando…' : open?.id === k.id ? 'Ocultar SKILL.md' : 'Ver SKILL.md'}</button>
        </div>
        {open?.id === k.id && <div className="hgdw-code">
          <pre data-gitdock="skill-md">{open.md}</pre>
          <div className="hgdw-code-actions"><CopyButton text={open.md} /><button type="button" className="hgd-btn hgd-btn--ghost" onClick={() => download('SKILL.md', open.md)}>Descargar</button>
            <button type="button" className="hgd-btn hgd-btn--ghost" onClick={() => { if (onOpen?.(`${open.name}/SKILL.md`, open.md)) onToast?.(`SKILL.md de «${open.name}» abierto en el editor.`); }}>Abrir en el editor</button></div>
        </div>}
      </li>)}</ul>}
  </div>;
}

export function ContextTab({ onOpen, onToast, version }) {
  const [q, setQ] = React.useState('');
  const [mode, setMode] = React.useState('strict');
  const [max, setMax] = React.useState<number | string>(2000);
  const s = useQuery(() => call({ action: 'context', q, mode, max_tokens: Number(max) }).then(d => d.context), [q, mode, max, version]);
  const c = s.data;
  return <div className="hgdw-pane">
    <div className="hgdw-pane-head"><div><h3>Contexto para tu agente</h3><p>Junta lo más útil de tu bóveda para una pregunta, sin pasar del límite de tokens. Respeta el modo de memoria y nunca incluye lo sellado.</p></div></div>
    <div className="hgdw-ctx-controls">
      <input className="hgdw-input" value={q} onChange={e => setQ(e.target.value)} placeholder="¿Sobre qué va a trabajar el agente? (vacío: lo más confiable)" aria-label="Tema del contexto" />
      <select className="hgdw-input" value={mode} onChange={e => setMode(e.target.value)} aria-label="Modo de memoria">{MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      <label className="hgdw-range-label">Hasta <b>{num(max)}</b> tokens<input className="hgdw-range" type="range" min="250" max="8000" step="250" value={max} onChange={e => setMax(e.target.value)} /></label>
    </div>
    {s.status === 'error' && <Failed error={s.error} />}
    {!c && s.status !== 'error' && <Loading label="Armando el contexto…" />}
    {c && <>
      <div className="hgdw-meter" role="img" aria-label={`${c.used_tokens} de ${c.max_tokens} tokens`}><i style={{ width: `${Math.min(100, (c.used_tokens / c.max_tokens) * 100)}%` }} /></div>
      <p className="hgdw-count" role="status">{num(c.used_tokens)} de {num(c.max_tokens)} tokens · {c.items.length} de {c.total_candidates} {c.total_candidates === 1 ? 'recurso' : 'recursos'} · modo {modeLabel(c.mode)}</p>
      {c.items.length === 0 ? <div className="hgdw-empty"><b>Nada entra en el contexto</b><p>Prueba con otras palabras, otro modo de memoria o más tokens.</p></div> : <>
        <ul className="hgdw-ctx-items">{c.items.map(it => <li key={it.id}><b>{it.title}</b><GateChip gate={it.gate_decision} /><span>{num(it.tokens)} tokens{it.truncated ? ' · recortado' : ''}</span></li>)}</ul>
        <div className="hgdw-code"><pre data-gitdock="context-md">{c.packed_markdown}</pre>
          <div className="hgdw-code-actions"><CopyButton text={c.packed_markdown} label="Copiar contexto" />
            <button type="button" className="hgd-btn hgd-btn--ghost" onClick={() => { if (onOpen?.('contexto-gitdock.md', c.packed_markdown)) onToast?.('Contexto abierto en el editor.'); }}>Abrir en el editor</button></div></div>
      </>}
    </>}
  </div>;
}

const ACTIONS = { create: 'Creado', update: 'Actualizado', delete: 'Borrado', 'token.create': 'Token creado', 'token.revoke': 'Token revocado' };
const via = v => (v === 'web' ? 'MCSI (este sitio)' : v === 'web:biblioteca-inicial' ? 'biblioteca inicial' : v.startsWith('gitdock:') ? `gitdock.exe · ${v.slice(8)}…` : v);
function Bars({ title, data, label = x => x }: { title: string; data?: Record<string, number>; label?: (k: string) => string }) {
  const entries = Object.entries(data || {}); const max = Math.max(1, ...entries.map(e => e[1]));
  return <div className="hgdw-bars"><h4>{title}</h4>{entries.length === 0 ? <p className="hgdw-muted">—</p> : entries.slice(0, 6).map(([k, n]) => <div key={k} className="hgdw-bar"><span>{label(k)}</span><i style={{ width: `${(n / max) * 100}%` }} /><b>{n}</b></div>)}</div>;
}
export function ActivityTab({ stats, version }) {
  const s = useQuery(() => call({ action: 'audit' }).then(d => d.audit), [version]);
  return <div className="hgdw-pane">
    <div className="hgdw-kpis">
      {[['Recursos', num(stats.total)], ['Sellados', num(stats.sealed)], ['Palabras', num(stats.words)], ['Tamaño', kb(stats.bytes)]].map(([k, v]) => <div key={k} className="hgdw-kpi"><small>{k}</small><b>{v}</b></div>)}
    </div>
    <div className="hgdw-bars-row">
      <Bars title="Categorías" data={stats.categories} label={catLabel} />
      <Bars title="Modos de memoria" data={stats.recall_modes} label={modeLabel} />
      <Bars title="Privacidad" data={stats.privacy} label={privacyLabel} />
    </div>
    <h4 className="hgdw-sub">Actividad</h4>
    {s.status === 'error' && <Failed error={s.error} />}
    {(s.status === 'loading' || s.status === 'idle') && !s.data && <Loading label="Cargando la actividad…" />}
    {s.data && (s.data.length === 0 ? <p className="hgdw-muted">Sin actividad todavía.</p>
      : <ol className="hgdw-timeline" data-gitdock="audit">{s.data.slice(0, 80).map((a, i) => <li key={i} className={`is-${a.action.replace('.', '-')}`}>
        <span className="hgdw-dot" aria-hidden="true" />
        <span><b>{ACTIONS[a.action] || a.action}</b> <code>{a.id}</code></span>
        <small>{via(a.via)} · {ago(a.at)}{a.sha256 ? <> · <code title={a.sha256}>{a.sha256.slice(0, 10)}</code></> : null}</small>
      </li>)}</ol>)}
  </div>;
}
export { reasonText, gateLabel };
