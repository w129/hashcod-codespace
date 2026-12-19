import React, { useEffect, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { AlertCircle, BrainCircuit, CheckCircle2, Download, LoaderCircle, RefreshCw, Search, Send, UserRound, X } from 'lucide-react';
import { fetchWithActionProof } from './adminPasskey';
import './mrn-admin.css';

// Admin › MRN: registro de todas las mini redes neuronales creadas en la plataforma (subidas, entrenadas o asignadas),
// cada una con su cuenta, y asignación de cualquiera a otra cuenta (/api/admin/minired, docs/MINIRED_ADMIN.md).
const ENDPOINT = '/api/admin/minired';
const ORIGIN = { subida: 'Subida', entrenada: 'Entrenada', asignada: 'Asignada', anterior: 'Anterior al registro' };
const dateTime = iso => new Date(iso).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' });

async function json(response) {
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) throw new Error(data?.error || `Error ${response.status}`);
  return data;
}

function download(name, bytes, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function AssignPanel({ model, accounts, onDone }) {
  const [q, setQ] = useState(''), [pick, setPick] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const matches = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (accounts || []).filter(a => a.id !== model.owner_id && (!needle || a.email.toLowerCase().includes(needle))).slice(0, 8);
  }, [accounts, q, model.owner_id]);
  async function assign() {
    if (!pick) return;
    setBusy(true); setError('');
    try {
      await json(await fetchWithActionProof(ENDPOINT, { action: 'assign', id: model.id, owner: pick.id, email: pick.email }, 'minired-assign', pick.id));
      onDone(pick);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <div className="hmrn-assign">
    <strong><Send size={15} aria-hidden="true"/> Asignar esta MRN a una cuenta</strong>
    <span>La cuenta elegida pasa a usarla para sus predicciones; su MRN anterior queda en el registro.</span>
    {pick ? <div className="hmrn-pick"><UserRound size={16}/><span>{pick.email}</span><button type="button" className="hmrn-icon" aria-label="Cambiar cuenta" onClick={() => setPick(null)}><X size={15}/></button></div>
      : <><label className="hmrn-search"><Search size={15} aria-hidden="true"/><input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar cuenta por correo" aria-label="Buscar cuenta"/></label>
        {accounts === null ? <p className="hadm-note"><LoaderCircle size={14} className="hmrn-spin"/> Cargando cuentas…</p>
          : <ul className="hmrn-accounts">{matches.map(a => <li key={a.id}><button type="button" onClick={() => setPick(a)}><UserRound size={15}/>{a.email}</button></li>)}
            {!matches.length && <li className="hadm-note">Ninguna cuenta coincide.</li>}</ul>}</>}
    {error && <p className="hmrn-msg" data-tone="bad" role="alert"><AlertCircle size={15}/>{error}</p>}
    <button type="button" className="hadm-btn hsec-primary" disabled={!pick || busy} onClick={assign}>{busy ? <LoaderCircle size={16} className="hmrn-spin"/> : <Send size={16}/>} {busy ? 'Asignando…' : 'Asignar MRN'}</button>
  </div>;
}

function Detail({ id, accounts, onAssigned }) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [done, setDone] = useState('');
  useEffect(() => {
    const c = new AbortController();
    setData(null); setError(''); setDone('');
    fetch(`${ENDPOINT}?id=${encodeURIComponent(id)}`, { credentials: 'same-origin', cache: 'no-store', signal: c.signal }).then(json).then(setData)
      .catch(e => { if (!c.signal.aborted) setError(e.message); });
    return () => c.abort();
  }, [id]);
  if (error) return <section className="hadm-card"><p className="hmrn-msg" data-tone="bad"><AlertCircle size={15}/>{error}</p></section>;
  if (!data) return <section className="hadm-card"><p className="hadm-note"><LoaderCircle size={15} className="hmrn-spin"/> Cargando MRN…</p></section>;
  const meta = data.metadata || {};
  const roles = Object.values(meta.roles_map || {}) as string[];
  const skills = Object.keys(meta.skills_map || {});
  const bytes = Uint8Array.from(atob(data.model_base64), c => c.charCodeAt(0));
  const base = `mrn-${data.version.slice(0, 10)}`;
  return <section className="hadm-card hmrn-detail" aria-label="Detalle de la MRN">
    <header className="hadm-card-head"><h2><BrainCircuit size={17} aria-hidden="true"/> {meta.red_nombre || 'MRN'}</h2>{data.activa && <span className="hmrn-badge" data-tone="ok">En uso</span>}</header>
    <dl className="hmrn-facts">
      <div><dt>Cuenta</dt><dd>{data.email || data.owner_id}</dd></div>
      <div><dt>Arquitectura</dt><dd>{data.arquitectura || '—'}</dd></div>
      <div><dt>Origen</dt><dd>{ORIGIN[data.origen] || data.origen}</dd></div>
      <div><dt>Precisión de entrenamiento</dt><dd>{data.precision == null ? '—' : `${Math.round(data.precision * 100)} %`}</dd></div>
      <div><dt>Creada</dt><dd>{dateTime(data.created_at)}</dd></div>
      <div><dt>Versión</dt><dd className="hmrn-mono">{data.version.slice(0, 16)}…</dd></div>
    </dl>
    <div className="hmrn-chips"><strong>{roles.length} roles</strong>{roles.map(r => <span key={r} className="hmrn-chip hmrn-chip-role">{r}</span>)}</div>
    <div className="hmrn-chips"><strong>{skills.length} skills</strong>{skills.slice(0, 60).map(s => <span key={s} className="hmrn-chip">{s}</span>)}{skills.length > 60 && <span className="hadm-note">+{skills.length - 60} más</span>}</div>
    <div className="hmrn-actions">
      <button type="button" className="hadm-btn" onClick={() => download(`${base}.onnx`, bytes, 'application/octet-stream')}><Download size={15}/> Modelo ONNX</button>
      <button type="button" className="hadm-btn" onClick={() => download(`${base}-metadata.json`, JSON.stringify(meta, null, 2), 'application/json')}><Download size={15}/> metadata.json</button>
    </div>
    {done ? <p className="hmrn-msg" data-tone="ok" role="status"><CheckCircle2 size={15}/>Asignada a {done}. Ya la usa para sus predicciones.</p>
      : <AssignPanel model={data} accounts={accounts} onDone={account => { setDone(account.email); onAssigned(); }} />}
  </section>;
}

export default function MrnView() {
  const reduced = useReducedMotion();
  const [page, setPage] = useState(null), [error, setError] = useState(''), [loading, setLoading] = useState(true);
  const [owner, setOwner] = useState(''), [q, setQ] = useState(''), [selected, setSelected] = useState(''), [refresh, setRefresh] = useState(0);
  const [accounts, setAccounts] = useState(null);
  useEffect(() => {
    fetch('/api/admin/accounts', { credentials: 'same-origin', cache: 'no-store' }).then(r => r.json()).then(d => setAccounts(d.ok ? d.accounts : [])).catch(() => setAccounts([]));
  }, []);
  async function load(before?: string) {
    setLoading(true); setError('');
    try {
      const params = new URLSearchParams(); if (owner) params.set('owner', owner); if (before) params.set('before', before);
      const data = await json(await fetch(`${ENDPOINT}?${params}`, { credentials: 'same-origin', cache: 'no-store' }));
      setPage(prev => before && prev ? { ...data, models: [...prev.models, ...data.models] } : data);
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, [owner, refresh]);   // eslint-disable-line react-hooks/exhaustive-deps
  const models = (page?.models || []).filter(m => !q.trim() || `${m.email} ${m.nombre || ''} ${m.arquitectura}`.toLowerCase().includes(q.trim().toLowerCase()));
  const ownerEmail = owner && (page?.models?.[0]?.email || accounts?.find(a => a.id === owner)?.email);

  return <motion.section initial={reduced ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .2 }} className="hadm-grid hmrn" aria-label="MRN">
    <header className="hadm-card hmrn-head">
      <div className="hmrn-head-icon"><BrainCircuit size={22} aria-hidden="true"/></div>
      <div><span className="hmrn-eyebrow">HASHCOD / ADMIN</span><h1>MRN · mini redes neuronales</h1>
        <p className="hadm-note">Todas las MRN creadas en la plataforma, con la cuenta a la que pertenecen. Cada subida o entrenamiento queda guardado; desde aquí puedes asignar cualquiera a otra cuenta.</p></div>
      <button type="button" className="hadm-btn" onClick={() => setRefresh(n => n + 1)} disabled={loading}><RefreshCw size={15} className={loading ? 'hmrn-spin' : undefined}/> Actualizar</button>
    </header>
    {page && <div className="hmrn-stats">
      <div><strong>{page.total}</strong><span>MRN guardadas</span></div>
      <div><strong>{page.accounts}</strong><span>cuentas con MRN</span></div>
      <div><strong>{(page.models || []).filter(m => m.activa).length}</strong><span>en uso (en esta página)</span></div>
    </div>}
    {error && <p className="hmrn-msg" data-tone="bad" role="alert"><AlertCircle size={15}/>{error}</p>}
    <div className="hmrn-columns">
      <section className="hadm-card hmrn-list" aria-label="Registro de MRN">
        <div className="hmrn-filters">
          <label className="hmrn-search"><Search size={15} aria-hidden="true"/><input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar por cuenta, nombre o arquitectura" aria-label="Buscar MRN"/></label>
          {owner && <button type="button" className="hmrn-owner-filter" onClick={() => setOwner('')}><UserRound size={14}/>{ownerEmail || 'Cuenta'} <X size={14}/></button>}
        </div>
        {!page && loading && <p className="hadm-note"><LoaderCircle size={15} className="hmrn-spin"/> Cargando registro…</p>}
        {page && !models.length && <div className="hmrn-empty"><BrainCircuit size={28} strokeWidth={1.4}/><strong>Sin MRN todavía</strong><span>Aparecen aquí en cuanto una cuenta sube o entrena su mini red en la Fábrica.</span></div>}
        <ul className="hmrn-rows">{models.map(m => <li key={m.id}>
          <button type="button" className="hmrn-row" aria-current={m.id === selected || undefined} onClick={() => setSelected(m.id)}>
            <span className="hmrn-row-main"><strong>{m.nombre || 'MRN'}</strong><small>{m.email || m.owner_id}</small></span>
            <span className="hmrn-row-meta">
              <span className="hmrn-badge">{ORIGIN[m.origen] || m.origen}</span>{m.activa && <span className="hmrn-badge" data-tone="ok">En uso</span>}
              <small>{m.arquitectura || '—'} · {m.roles} roles · {m.skills} skills{m.precision != null ? ` · ${Math.round(m.precision * 100)} %` : ''}</small>
              <small>{dateTime(m.created_at)}</small>
            </span>
          </button>
          {!owner && <button type="button" className="hmrn-link" onClick={() => setOwner(m.owner_id)}>Ver todas las de esta cuenta</button>}
        </li>)}</ul>
        {page?.has_more && <button type="button" className="hadm-btn hmrn-more" disabled={loading} onClick={() => load(page.next_cursor)}>{loading ? 'Cargando…' : 'Cargar más'}</button>}
      </section>
      <div className="hmrn-side">{selected ? <Detail key={selected} id={selected} accounts={accounts} onAssigned={() => setRefresh(n => n + 1)} />
        : <section className="hadm-card hmrn-hint"><BrainCircuit size={24} strokeWidth={1.4}/><span>Elige una MRN para ver sus roles y skills, descargarla o asignarla a una cuenta.</span></section>}</div>
    </div>
  </motion.section>;
}
