import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import CloudroomIcon from './CloudroomIcon';
import './cloudroom-tool.css';

// Cloudroom (github.com/davidondrej/cloudroom, Apache-2.0): several AI coding agents — Claude Code, Codex, Pi, OpenCode… —
// working in ONE shared room (the same folder), driven through the account's own Cloudroom core over its HTTP API, relayed
// by /api/cloudroom (cloudroom-api.php: token encrypted server-side, https-only, public addresses only). Every file an agent
// writes with its file tool is saved to Files automatically; replies can be saved too. Cloudroom's own palette (lime #BFFF00
// on #0a0a0a); agent cards and status pills adapted from Beautiful UI / Spectrum UI patterns, motion via Animate UI's
// approach (motion/react), reduced motion respected.

const API = '/api/cloudroom';
const LABELS = { 'claude-code': 'Claude Code', codex: 'Codex', pi: 'Pi', opencode: 'OpenCode', cursor: 'Cursor', hermes: 'Hermes', devin: 'Devin', droid: 'Droid', openclaw: 'OpenClaw' };
const STATE_TEXT = { running: 'Trabajando', starting_turn: 'Trabajando', starting: 'Arrancando', pending: 'Arrancando', resuming: 'Reanudando', idle: 'Listo', sleeping: 'En reposo',
  interrupting: 'Deteniendo', closing: 'Cerrando', closed: 'Cerrado', failed: 'Con error', process_lost: 'Perdido', suspended: 'Suspendido', waiting_for_files: 'Esperando archivos' };
const BUSY = new Set(['running', 'starting_turn', 'starting', 'pending', 'resuming', 'interrupting']);
const AUTO_KEY = 'hashcod-cloudroom-autosave';

async function call(json) {
  const response = await fetch(API, json ? { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify(json) }
    : { credentials: 'same-origin' }).catch(() => null);
  const data = response ? await response.json().catch(() => ({})) : { ok: false, error: 'Sin conexión con la plataforma.' };
  return { status: response ? response.status : 0, ...data };
}

/** Files an agent wrote with its file tool: objects carrying a path and the full content (Claude Code Write, Pi write…). */
export function findWrites(value, out = [], depth = 0) {
  if (!value || typeof value !== 'object' || depth > 6) return out;
  const path = value.file_path ?? value.filePath ?? value.path;
  const content = value.content ?? value.contents ?? value.file_text;
  if (typeof path === 'string' && typeof content === 'string' && path.trim() && path.length < 400 && content.length <= 5 * 1048576) out.push({ path: path.trim(), content });
  else for (const v of Array.isArray(value) ? value : Object.values(value)) findWrites(v, out, depth + 1);
  return out;
}
const baseName = p => p.split(/[\\/]/).filter(Boolean).pop() || 'archivo.txt';
const hashOf = text => { let h = 2166136261; for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
const modelsOf = h => (Array.isArray(h?.models) ? h.models : []).map(m => (typeof m === 'string' ? m : m?.id || m?.name)).filter(Boolean);

const EMPTY_VIEW = { after: 0, turns: [], files: [], state: '', current: '' };
/** Pure: an agent's view after some event records, and the files they added (path + content). */
export function applyRecords(view, records, id, auto) {
  const v = view || EMPTY_VIEW;
  let { state, current } = v; const turns = [...v.turns]; const files = [...v.files]; const added = [];
  let after = v.after;
  for (const r of records) {
    if ((r.sequence || 0) <= v.after) continue;   // already applied
    after = Math.max(after, r.sequence || 0);
    const d = r.data || {};
    const rid = d.request_id || 'turn';
    if (r.kind === 'receipt') {
      if (['accepted', 'delivered'].includes(d.state)) { current = rid; state = 'running'; }
      if (['completed', 'interrupted', 'failed', 'unknown'].includes(d.state)) {
        for (let i = 0; i < turns.length; i++) if (turns[i].rid === rid) turns[i] = { ...turns[i], done: true };
        if (current === rid) current = '';
        state = d.state === 'failed' ? 'failed' : 'idle';
      }
    } else if (r.kind === 'state' && typeof d.state === 'string') state = d.state;
    else if (r.kind === 'text_delta') {
      const piece = typeof d.delta === 'string' ? d.delta : typeof d.text === 'string' ? d.text : '';
      const i = turns.findIndex(t => t.role === 'agent' && t.rid === rid);
      if (i >= 0) turns[i] = { ...turns[i], text: turns[i].text + piece };
      else turns.push({ id: `${id}-${rid}-a`, role: 'agent', rid, text: piece, done: false });
    } else if (['item_started', 'item_completed', 'tool_snapshot'].includes(r.kind)) {
      for (const w of findWrites(d)) {
        const key = `${id}:${w.path}:${hashOf(w.content)}`;
        if (files.some(f => f.key === key)) continue;
        const f = { key, path: w.path, content: w.content, status: auto ? 'pending' : 'idle' };
        files.push(f); added.push(f);
      }
    }
  }
  return { view: { after, turns, files, state, current }, added };
}

/** One agent of the room: transcript built from its event stream, files it created, a box to talk to it. */
function AgentCard({ session, view, onSend, onInterrupt, onClose, onSaveReply, onSaveFile, reduce }) {
  const [text, setText] = useState('');
  const box = useRef(null);
  const busy = BUSY.has(view.state || session.state);
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [view.turns]);
  const label = LABELS[session.harness] || session.harness;
  const submit = event => { event.preventDefault(); const t = text.trim(); if (!t) return; onSend(t); setText(''); };
  return <motion.article className={`crm-agent${busy ? ' is-busy' : ''}`} layout={!reduce} initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={reduce ? undefined : { opacity: 0, scale: .98 }}
    aria-label={`Agente ${label}`}>
    <header className="crm-agent-head">
      <span className="crm-avatar" aria-hidden="true">{label.slice(0, 2)}</span>
      <div className="crm-agent-title"><b>{label}</b><small>{session.model || 'modelo por defecto'} · {session.session_id.slice(3, 15)}</small></div>
      <span className={`crm-pill${busy ? ' is-busy' : ''}`}><i aria-hidden="true" />{STATE_TEXT[view.state || session.state] || view.state || session.state}</span>
    </header>
    <div className="crm-transcript" ref={box} aria-live="polite">
      {view.turns.length === 0 && <p className="crm-empty-line">Sin mensajes todavía. Escríbele abajo.</p>}
      {view.turns.map(t => <div key={t.id} className={`crm-msg crm-msg--${t.role}`}>
        <span className="crm-msg-who">{t.role === 'user' ? 'Tú' : label}</span>
        <p>{t.text || (t.role === 'agent' ? '…' : '')}</p>
        {t.role === 'agent' && t.done && t.text && <button type="button" className="crm-link" onClick={() => onSaveReply(t)}>{t.saved ? 'Respuesta en Files ✓' : 'Guardar respuesta en Files'}</button>}
      </div>)}
    </div>
    {view.files.length > 0 && <ul className="crm-files" aria-label="Archivos creados por este agente">
      {view.files.map(f => <li key={f.key} className={f.status}><span title={f.path}>{baseName(f.path)}</span>
        {f.status === 'saved' ? <small>en Files ✓</small> : f.status === 'pending' ? <small>guardando…</small>
          : <button type="button" className="crm-link" onClick={() => onSaveFile(f)}>{f.status === 'error' ? 'Reintentar' : 'Guardar en Files'}</button>}</li>)}
    </ul>}
    <form className="crm-compose" onSubmit={submit}>
      <label className="crm-sr" htmlFor={`crm-in-${session.session_id}`}>Mensaje para {label}</label>
      <textarea id={`crm-in-${session.session_id}`} rows={2} maxLength={32000} placeholder={`Pídele algo a ${label}…`} value={text} onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(e); }} />
      <div className="crm-compose-actions">
        <button type="button" className="crm-btn crm-btn--ghost" onClick={onClose} title="Cerrar este agente (su historial se conserva en el core)">Cerrar</button>
        {busy && view.current && <button type="button" className="crm-btn crm-btn--ghost" onClick={() => onInterrupt(view.current)}>Detener</button>}
        <button type="submit" className="crm-btn" disabled={!text.trim()}>Enviar</button>
      </div>
    </form>
  </motion.article>;
}

export default function CloudroomTool({ onClose, onPublish }) {
  const reduce = useReducedMotion();
  const dialog = useRef(null);
  const [conn, setConn] = useState({ status: 'loading', url: null, error: '', server: null, servers: [], corePort: 9840 });
  const [form, setForm] = useState({ url: '', token: '', server: '', setPort: true, mode: 'server' });
  const [busy, setBusy] = useState('');
  const [caps, setCaps] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [views, setViews] = useState({});              // session id → { after, turns, files, state, current }
  const [draft, setDraft] = useState({ harness: '', model: '', prompt: '' });
  const [error, setError] = useState('');
  const [auto, setAuto] = useState(() => { try { return localStorage.getItem(AUTO_KEY) !== '0'; } catch { return true; } });
  const viewsRef = useRef(views); viewsRef.current = views;
  const autoRef = useRef(auto); autoRef.current = auto;
  const savedRef = useRef(new Set());
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  useEffect(() => {
    const previous = document.body.style.overflow; document.body.style.overflow = 'hidden';
    const onKey = event => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = previous; window.removeEventListener('keydown', onKey); };
  }, [onClose]);

  const loadRoom = useCallback(async () => {
    const [c, s] = await Promise.all([call({ action: 'capabilities' }), call({ action: 'sessions' })]);
    if (!alive.current) return;
    if (c.ok) { setCaps(c.data); setDraft(d => (d.harness ? d : { ...d, harness: (c.data?.harnesses || [])[0]?.id || 'claude-code' })); }
    if (s.ok) setSessions((s.data?.sessions || []).filter(x => x.state !== 'closed'));
    if (!c.ok && !s.ok) setError(c.error || 'No se pudo leer tu core de Cloudroom.');
  }, []);

  useEffect(() => { (async () => {
    const r = await call();
    if (!alive.current) return;
    if (r.status === 401) { setConn({ status: 'signin', url: null, error: r.error || '' }); return; }
    if (!r.ok) { setConn({ status: 'error', url: null, error: r.error || 'No se pudo abrir Cloudroom.' }); return; }
    const servers = r.servers || [];
    setConn({ status: r.connected ? 'connected' : 'disconnected', url: r.url, error: '', server: r.server || null, servers, corePort: r.corePort || 9840 });
    // prefer one of «Mis servidores» (https://s<n>.<domain>): online first, then the one already on the core's port
    const pick = [...servers].sort((a, b) => (b.online - a.online) || ((b.port === (r.corePort || 9840)) - (a.port === (r.corePort || 9840))))[0];
    setForm(f => ({ ...f, mode: servers.length ? 'server' : 'url', server: pick?.id || '', setPort: pick ? pick.port !== (r.corePort || 9840) : true }));
  })(); }, []);
  useEffect(() => { dialog.current?.querySelector('[data-autofocus]')?.focus(); }, [conn.status]);
  useEffect(() => { if (conn.status === 'connected') loadRoom(); }, [conn.status, loadRoom]);

  // Files keeps every file under its own code (it asks for it): one save at a time, and «saved» only when Files says so
  const chain = useRef(Promise.resolve());
  const saveFile = useCallback((name, content, type = 'text/plain') => {
    const run = chain.current.then(async () => {
      if (!onPublish) throw new Error('Files no está disponible.');
      const ok = await onPublish(new File([content], name, { type }));
      if (ok === false) throw new Error('Files no guardó el archivo.');
      return true;
    });
    chain.current = run.catch(() => {});
    return run;
  }, [onPublish]);

  const saveOne = useCallback((id, f) => {
    const mark = status => setViews(all => ({ ...all, [id]: { ...all[id], files: all[id].files.map(x => (x.key === f.key ? { ...x, status } : x)) } }));
    mark('pending');
    saveFile(baseName(f.path), f.content).then(() => mark('saved')).catch(() => mark('error'));
  }, [saveFile]);

  // follow every agent's events (polling through the relay), building its transcript and saving what it writes
  const ingest = useCallback((id, records) => {
    const auto = autoRef.current;
    const { added } = applyRecords(viewsRef.current[id], records, id, auto);   // decided once, outside React's updater
    setViews(all => ({ ...all, [id]: applyRecords(all[id], records, id, auto).view }));
    for (const f of added) {
      if (!auto || savedRef.current.has(f.key)) continue;
      savedRef.current.add(f.key);
      saveOne(id, f);
    }
  }, [saveOne]);

  useEffect(() => {
    if (conn.status !== 'connected' || sessions.length === 0) return undefined;
    let stop = false;
    const tick = async () => {
      for (const s of sessions) {
        if (stop) return;
        const r = await call({ action: 'events', session: s.session_id, after: viewsRef.current[s.session_id]?.after || 0 });
        if (r.ok) { const d = r.data; const list = Array.isArray(d) ? d : d?.records || d?.events || []; if (list.length) ingest(s.session_id, list); }
      }
    };
    tick();
    const t = setInterval(tick, 2000);
    const s = setInterval(loadRoom, 8000);
    return () => { stop = true; clearInterval(t); clearInterval(s); };
  }, [conn.status, sessions, ingest, loadRoom]);

  const connect = async event => {
    event.preventDefault(); setBusy('connect'); setError('');
    const r = await call(form.mode === 'server' ? { action: 'connect', server: form.server, token: form.token.trim(), setPort: form.setPort } : { action: 'connect', url: form.url.trim(), token: form.token.trim() });
    if (!alive.current) return;
    setBusy('');
    if (!r.ok) { setError(r.error || 'No se pudo conectar.'); return; }
    setForm(f => ({ ...f, url: '', token: '' }));
    setConn(c => ({ ...c, status: 'connected', url: r.url, server: r.server || null, error: '' }));
  };
  const disconnect = async () => {
    setBusy('disconnect'); await call({ action: 'disconnect' });
    if (!alive.current) return;
    setBusy(''); setSessions([]); setViews({}); setCaps(null); setConn(c => ({ ...c, status: 'disconnected', url: null, server: null, error: '' }));
  };
  const harnesses = caps?.harnesses || [];
  const chosen = harnesses.find(h => h.id === draft.harness);
  const models = modelsOf(chosen);
  const roomFolder = useMemo(() => sessions.find(s => s.workspace)?.workspace || '', [sessions]);
  const addAgent = async event => {
    event.preventDefault(); setBusy('start'); setError('');
    const r = await call({ action: 'start', harness: draft.harness, model: draft.model, prompt: draft.prompt.trim(), workspace: roomFolder });
    if (!alive.current) return;
    setBusy('');
    if (!r.ok) { setError(r.error || 'No se pudo añadir el agente.'); return; }
    if (draft.prompt.trim()) setViews(all => ({ ...all, [r.session]: { after: 0, files: [], state: 'running', current: '', turns: [{ id: `${r.session}-u0`, role: 'user', text: draft.prompt.trim() }] } }));
    setDraft(d => ({ ...d, prompt: '' }));
    loadRoom();
  };
  const send = async (id, text) => {
    setViews(all => { const v = all[id] || { after: 0, turns: [], files: [], state: '', current: '' }; return { ...all, [id]: { ...v, state: 'running', turns: [...v.turns, { id: `${id}-u${Date.now()}`, role: 'user', text }] } }; });
    const r = await call({ action: 'prompt', session: id, text });
    if (!r.ok) setError(r.error || 'No se pudo enviar el mensaje.');
  };
  const interrupt = async (id, target) => { const r = await call({ action: 'interrupt', session: id, target }); if (!r.ok) setError(r.error || 'No se pudo detener.'); };
  const closeAgent = async id => { const r = await call({ action: 'close', session: id }); if (!r.ok) { setError(r.error || 'No se pudo cerrar.'); return; } setSessions(list => list.filter(s => s.session_id !== id)); };
  const saveReply = async (id, turn) => {
    const label = LABELS[sessions.find(s => s.session_id === id)?.harness] || 'agente';
    try {
      await saveFile(`cloudroom-${label.toLowerCase().replace(/\s+/g, '-')}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.md`, `# Respuesta de ${label} (Cloudroom)\n\n${turn.text}\n`, 'text/markdown');
      setViews(all => ({ ...all, [id]: { ...all[id], turns: all[id].turns.map(t => (t.id === turn.id ? { ...t, saved: true } : t)) } }));
    } catch { setError('No se pudo guardar la respuesta en Files.'); }
  };
  const toggleAuto = () => setAuto(a => { try { localStorage.setItem(AUTO_KEY, a ? '0' : '1'); } catch { /* storage blocked */ } return !a; });

  const host = conn.url ? conn.url.replace(/^https:\/\//, '') : '';
  const lock = <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>;
  return createPortal(<div className="htk-backdrop crm-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <motion.section ref={dialog} id="d5CloudroomTool" className="crm" role="dialog" aria-modal="true" aria-labelledby="crm-title"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: .985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: reduce ? 0 : .2 }}>
      <header className="crm-head">
        <span className="crm-mark"><CloudroomIcon /></span>
        <div className="crm-titles"><span className="crm-eyebrow">Hashcod · Cloudroom</span><h2 id="crm-title">Sala de agentes</h2></div>
        {conn.status === 'connected' && <span className="crm-conn" title={conn.server ? `${conn.server.name} · ${conn.url}` : conn.url}><i aria-hidden="true" />{lock}<span className="crm-conn-host">{host}</span></span>}
        {conn.status === 'connected' && <button type="button" className="crm-btn crm-btn--ghost" disabled={busy === 'disconnect'} onClick={disconnect}>Desconectar</button>}
        <button type="button" className="crm-x" aria-label="Cerrar" onClick={onClose}>×</button>
      </header>

      <div className="crm-body">
        {conn.status === 'loading' && <div className="crm-skeleton" aria-hidden="true"><span /><span /><span /></div>}
        {conn.status === 'signin' && <div className="crm-empty"><b>Inicia sesión con tu cuenta</b><p>{conn.error || 'Cloudroom se conecta a tu propio core desde tu cuenta de Hashcod.'}</p></div>}
        {conn.status === 'error' && <p className="crm-error" role="alert">{conn.error}</p>}

        {conn.status === 'disconnected' && <div className="crm-connect">
          <div className="crm-connect-intro">
            <b>Varios agentes de IA trabajando juntos en la misma sala</b>
            <p>Conecta tu <b>core de Cloudroom</b> (el servicio abierto que ejecuta Claude Code, Codex, Pi, OpenCode y más) y dirige a varios agentes en la misma carpeta. Todo lo que creen se guarda en <b>Files</b>.</p>
            <ol>
              <li>En un servidor Ubuntu 24.04: <code>curl -fsSL https://cloudroom.dev/install.sh -o install.sh && sudo bash install.sh</code></li>
              <li>Publícalo con <b>«Mis servidores»</b>: tendrá su dirección <b>https://s&lt;número&gt;.hashcodcodespace.dev</b> (aunque el servidor sea privado, la plataforma entra con tu sesión).</li>
              <li>Elige el servidor y pega su token (<code>CLOUDROOM_TOKEN</code>). El token se guarda cifrado y no vuelve a mostrarse.</li>
            </ol>
            <a className="crm-link" href="https://github.com/davidondrej/cloudroom/blob/main/core/docs/setup.md" target="_blank" rel="noopener noreferrer">Guía de instalación del core ↗</a>
          </div>
          <form className="crm-connect-form" onSubmit={connect} noValidate>
            {conn.servers.length > 0 && <div className="crm-modes" role="tablist" aria-label="Dónde está tu core">
              <button type="button" role="tab" aria-selected={form.mode === 'server'} onClick={() => setForm(f => ({ ...f, mode: 'server' }))}>Mis servidores</button>
              <button type="button" role="tab" aria-selected={form.mode === 'url'} onClick={() => setForm(f => ({ ...f, mode: 'url' }))}>Otra dirección https</button>
            </div>}
            {form.mode === 'server' && conn.servers.length > 0 ? <fieldset className="crm-servers">
              <legend>Servidor donde corre el core</legend>
              {conn.servers.map(sv => <label key={sv.id} className={`crm-server${form.server === sv.id ? ' is-on' : ''}`}>
                <input type="radio" name="crm-server" value={sv.id} checked={form.server === sv.id} data-autofocus={form.server === sv.id ? true : undefined}
                  onChange={() => setForm(f => ({ ...f, server: sv.id, setPort: sv.port !== conn.corePort }))} />
                <span className="crm-server-main"><b>{sv.name}</b><code>{sv.address.replace(/^https:\/\//, '')}</code></span>
                <span className={`crm-pill${sv.online ? ' is-busy' : ''}`}><i aria-hidden="true" />{sv.online ? 'En línea' : 'Desconectado'}</span>
              </label>)}
              {(() => { const sv = conn.servers.find(x => x.id === form.server); return sv && sv.port !== conn.corePort && <label className="crm-check">
                <input type="checkbox" checked={form.setPort} onChange={e => setForm(f => ({ ...f, setPort: e.target.checked }))} />
                Publicar en este servidor el puerto {conn.corePort} del core{sv.port ? ` (ahora publica el ${sv.port})` : ''}</label>; })()}
            </fieldset>
            : <>
              {conn.servers.length === 0 && <div className="crm-hint">
                <b>Recomendado: publícalo con «Mis servidores»</b>
                <p>Conecta el equipo donde corre Cloudroom en «Mis servidores» y tendrá su dirección <code>https://s&lt;número&gt;.hashcodcodespace.dev</code>, sin abrir puertos. Luego vuelve aquí y elígelo.</p>
                <button type="button" className="crm-btn crm-btn--ghost" onClick={() => { onClose(); setTimeout(() => document.querySelector('[aria-label="Abrir Mis servidores"]')?.click(), 0); }}>Abrir Mis servidores</button>
              </div>}
              <label>Dirección https del core<input data-autofocus={conn.servers.length === 0 ? undefined : true} type="url" inputMode="url" autoComplete="off" spellCheck="false" placeholder="https://cloudroom.tu-dominio.com" value={form.url} onChange={e => setForm(f => ({ ...f, url: e.target.value }))} /></label>
            </>}
            <label>Token<input type="password" autoComplete="off" spellCheck="false" placeholder="CLOUDROOM_TOKEN" value={form.token} onChange={e => setForm(f => ({ ...f, token: e.target.value }))} /></label>
            <button type="submit" className="crm-btn" disabled={busy === 'connect' || !form.token.trim() || (form.mode === 'server' ? !form.server : !form.url.trim())}>{busy === 'connect' ? 'Conectando…' : 'Conectar'}</button>
            {error && <p className="crm-error" role="alert">{error}</p>}
          </form>
        </div>}

        {conn.status === 'connected' && <>
          <form className="crm-new" onSubmit={addAgent} aria-label="Añadir un agente a la sala">
            <label>Agente<select data-autofocus value={draft.harness} onChange={e => setDraft(d => ({ ...d, harness: e.target.value, model: '' }))}>
              {harnesses.length === 0 && <option value="">Leyendo agentes…</option>}
              {harnesses.map(h => <option key={h.id} value={h.id}>{LABELS[h.id] || h.id}</option>)}
            </select></label>
            <label>Modelo<select value={draft.model} onChange={e => setDraft(d => ({ ...d, model: e.target.value }))}>
              <option value="">{chosen?.model ? `Por defecto (${chosen.model})` : 'Por defecto'}</option>
              {models.map(m => <option key={m} value={m}>{m}</option>)}
            </select></label>
            <label className="crm-new-prompt">Primer encargo (opcional)<input maxLength={32000} placeholder="Ej.: crea la página de inicio en index.html" value={draft.prompt} onChange={e => setDraft(d => ({ ...d, prompt: e.target.value }))} /></label>
            <button type="submit" className="crm-btn" disabled={busy === 'start' || !draft.harness}>{busy === 'start' ? 'Añadiendo…' : '+ Añadir a la sala'}</button>
          </form>
          <div className="crm-bar">
            <span>{sessions.length} {sessions.length === 1 ? 'agente' : 'agentes'} en la sala{roomFolder ? <> · carpeta <code title={roomFolder}>{baseName(roomFolder)}</code></> : ''}</span>
            <label className="crm-switch" title="Files protege cada archivo con su propio código: te lo pedirá al guardar cada uno"><input type="checkbox" checked={auto} onChange={toggleAuto} /><span aria-hidden="true" />Guardar en Files lo que creen</label>
          </div>
          {auto && <p className="crm-note">Cada archivo que escriba un agente se guarda en Files, de uno en uno. Files protege cada archivo con su propio código y te lo pedirá al guardarlo.</p>}
          {error && <p className="crm-error" role="alert">{error} <button type="button" className="crm-link" onClick={() => setError('')}>Cerrar</button></p>}
          {sessions.length === 0
            ? <div className="crm-empty"><b>La sala está vacía</b><p>Añade tu primer agente arriba. Los siguientes trabajarán en la misma carpeta.</p></div>
            : <div className="crm-grid"><AnimatePresence initial={false}>
                {sessions.map(s => <AgentCard key={s.session_id} session={s} reduce={reduce} view={views[s.session_id] || { turns: [], files: [], state: '', current: '' }}
                  onSend={t => send(s.session_id, t)} onInterrupt={target => interrupt(s.session_id, target)} onClose={() => closeAgent(s.session_id)} onSaveReply={turn => saveReply(s.session_id, turn)} onSaveFile={f => saveOne(s.session_id, f)} />)}
              </AnimatePresence></div>}
        </>}
      </div>
      <footer className="crm-foot">Basado en <a href="https://github.com/davidondrej/cloudroom" target="_blank" rel="noopener noreferrer">Cloudroom</a> (Apache-2.0). Tus agentes corren en tu core; la plataforma solo transmite, por https.</footer>
    </motion.section>
  </div>, document.body);
}
