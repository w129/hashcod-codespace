import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Checkbox } from './animate-ui/checkbox-radix';
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from './animate-ui/accordion-radix';
import PiIcon from './PiIcon';
import { LIMITS, Workspace, cleanPath, runAgent, titleOf } from './pi-engine';
import { deleteProject, deleteSession, listProjects, listSessions, newProject, newSession, saveProject, saveSession } from './pi-store';
import './tokenization.css';
import './pdf-extract.css';
import './pi-tool.css';

// Espacio de agentes: a PI-Desktop-style workspace (projects, persistent sessions, agent with tools, plan, sub-agents, model freedom) adapted
// to the platform. Open to everyone (free or Pro): the user brings their own API key. The agent works only inside a virtual project stored
// in this browser; the server relays one model turn at a time (pi-agent.php) and has no tools of its own.
const PROVIDERS = {
  anthropic: { label: 'Anthropic', model: 'claude-sonnet-5-5', models: ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5'], hint: 'sk-ant-…' },
  openai: { label: 'OpenAI', model: 'gpt-4o', models: ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1'], hint: 'sk-…' },
  openrouter: { label: 'OpenRouter (cientos de modelos)', model: 'anthropic/claude-sonnet-5-5', models: ['anthropic/claude-sonnet-5-5', 'openai/gpt-4o', 'google/gemini-2.0-flash-001', 'deepseek/deepseek-chat'], hint: 'sk-or-…' },
};
const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|jsonl|xml|html?|css|scss|ya?ml|toml|ini|log|js|mjs|cjs|ts|jsx|tsx|py|php|java|c|h|cpp|go|rs|sql|sh|rb|vue)$/i;
const STATUS_LABEL = { pendiente: 'Pendiente', en_curso: 'En curso', hecho: 'Hecho' };
const TOOL_LABEL = { list_files: 'Listar archivos', read_file: 'Leer', write_file: 'Escribir', edit_file: 'Editar', delete_file: 'Borrar', search: 'Buscar', update_plan: 'Actualizar plan', delegate: 'Delegar a subagente' };
const kb = n => (n < 1024 ? `${n} car.` : `${(n / 1024).toFixed(1)} KB`);

async function api(path, options = {}) {
  const response = await fetch('/api/pi-agent/' + path, {
    credentials: 'same-origin', cache: 'no-store', ...options,
    headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
  });
  let data = {};
  try { data = await response.json(); } catch { data = {}; }
  if (!response.ok || !data.ok) throw Object.assign(new Error(data.error || 'No se pudo completar la solicitud.'), { code: data.code, status: response.status });
  return data;
}

// canonical messages -> display items (tool results are attached to their calls)
function toItems(messages) {
  const items = [];
  const results = new Map(messages.filter(m => m.role === 'tool').flatMap(m => m.results.map(r => [r.id, r])));
  for (const m of messages) {
    if (m.role === 'user') items.push({ kind: 'user', text: m.content });
    else if (m.role === 'assistant') {
      if (m.text) items.push({ kind: 'assistant', text: m.text });
      for (const call of m.toolCalls || []) items.push({ kind: 'tool', call, result: results.get(call.id) });
    }
  }
  return items;
}

function ToolCard({ item }) {
  const { call, result, depth = 0 } = item;
  const detail = call.input?.path || call.input?.query || call.input?.task || call.input?.prefix || '';
  return <details className={`hpi-tool${result?.isError ? ' hpi-tool--error' : ''}`} style={{ marginLeft: depth * 16 }}>
    <summary><span className="hpi-tool-name">{TOOL_LABEL[call.name] || call.name}</span>{detail && <code>{String(detail).slice(0, 60)}</code>}<span className="hpi-tool-state">{result ? (result.isError ? 'error' : 'listo') : 'en curso…'}</span></summary>
    {call.name === 'write_file' && <pre>{String(call.input?.content ?? '').slice(0, 3000)}</pre>}
    {call.name === 'edit_file' && <pre>{`- ${String(call.input?.old ?? '').slice(0, 1200)}\n+ ${String(call.input?.new ?? '').slice(0, 1200)}`}</pre>}
    {result && <pre>{String(result.content).slice(0, 4000)}</pre>}
  </details>;
}

export default function PiTool({ files: cloudFiles, onPublish, onClose }) {
  const [projects, setProjects] = useState([]);
  const [project, setProject] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [session, setSession] = useState(null);
  const [status, setStatus] = useState(null);                  // {configured, provider, model}
  const [key, setKey] = useState({ provider: 'anthropic', model: PROVIDERS.anthropic.model, apiKey: '', consent: false });
  const [model, setModel] = useState('');
  const [open, setOpen] = useState('');
  const [text, setText] = useState('');
  const [live, setLive] = useState([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState('files');
  const [current, setCurrent] = useState('');                  // open file path
  const [draft, setDraft] = useState('');
  const [newName, setNewName] = useState('');
  const alive = useRef(true), abort = useRef(null), logEnd = useRef(null), picker = useRef(null);
  const reduce = useReducedMotion();

  const ws = useMemo(() => new Workspace(project?.files || {}), [project]);
  const plan = session?.plan || [];

  useEffect(() => { alive.current = true; return () => { alive.current = false; abort.current?.abort(); }; }, []);
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = event => { if (event.key === 'Escape' && !running) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = previous; window.removeEventListener('keydown', onKey); };
  }, [onClose, running]);

  useEffect(() => {
    api('status').then(data => { if (!alive.current) return; setStatus(data); if (data.configured) { setModel(data.model); setKey(k => ({ ...k, provider: data.provider, model: data.model })); } else setOpen('model'); }).catch(() => setOpen('model'));
    (async () => {
      let list = await listProjects();
      if (!list.length) { const first = await saveProject(newProject('Mi primer proyecto')); list = [first]; }
      if (!alive.current) return;
      setProjects(list); setProject(list[0]);
    })();
  }, []);
  useEffect(() => {
    if (!project) return;
    listSessions(project.id).then(async list => {
      if (!alive.current) return;
      if (!list.length) list = [await saveSession(newSession(project.id))];
      setSessions(list); setSession(list[0]); setCurrent(''); setLive([]);
    });
  }, [project?.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { logEnd.current?.scrollIntoView?.({ block: 'end' }); }, [session?.messages, live]);

  const persistProject = useCallback(async files => {
    const next = await saveProject({ ...project, files });
    setProject(next); setProjects(list => [next, ...list.filter(p => p.id !== next.id)]);
    return next;
  }, [project]);

  /* ---------- model key ---------- */
  const saveKey = async event => {
    event.preventDefault();
    if (busy || !key.apiKey.trim() || !key.consent || !key.model.trim()) return;
    setBusy(true); setError('');
    try {
      const data = await api('key', { method: 'POST', body: JSON.stringify({ provider: key.provider, model: key.model.trim(), apiKey: key.apiKey.trim(), consent: true }) });
      if (!alive.current) return;
      setStatus({ ok: true, configured: true, provider: data.provider, model: data.model }); setModel(data.model);
      setKey(k => ({ ...k, apiKey: '', consent: false })); setOpen(''); setNotice('Clave validada: se guarda cifrada 30 minutos y no se muestra de nuevo.');
    } catch (failure) { if (alive.current) setError(failure.message); } finally { if (alive.current) setBusy(false); }
  };
  const forgetKey = async () => { try { await api('key', { method: 'DELETE' }); } catch { /* ignore */ } setStatus({ configured: false }); setOpen('model'); };

  /* ---------- agent turn ---------- */
  const send = async event => {
    event?.preventDefault();
    const prompt = text.trim();
    if (!prompt || running || !session || !project) return;
    if (!status?.configured) { setOpen('model'); setError('Conecta tu clave de API para empezar.'); return; }
    setError(''); setNotice(''); setText(''); setRunning(true); setLive([{ kind: 'user', text: prompt }]);
    const controller = new AbortController(); abort.current = controller;
    const workspace = new Workspace(project.files);
    let sessionPlan = session.plan, usage = { ...session.usage };
    const history = session.messages;
    const onEvent = e => {
      if (e.type === 'text') setLive(items => [...items, { kind: 'assistant', text: e.text, depth: e.depth }]);
      else if (e.type === 'tool') setLive(items => [...items, { kind: 'tool', call: e.call, depth: e.depth }]);
      else if (e.type === 'result') setLive(items => items.map(i => (i.kind === 'tool' && i.call.id === e.call.id ? { ...i, result: e.result } : i)));
      else if (e.type === 'plan') { sessionPlan = e.items; setSession(s => ({ ...s, plan: e.items })); }
      else if (e.type === 'usage' && !e.depth) usage = { input: usage.input + (e.usage.input || 0), output: usage.output + (e.usage.output || 0) };
    };
    const relay = async ({ system, messages, tools }) => {
      const data = await api('chat', { method: 'POST', signal: controller.signal, body: JSON.stringify({ system, messages, tools, model: model || undefined, maxTokens: 4096 }) });
      return data;
    };
    try {
      const out = await runAgent({ send: relay, project: project.name, ws: workspace, history, userText: prompt, plan: sessionPlan, signal: controller.signal, onEvent });
      if (!alive.current) return;
      const messages = [...history, ...out.messages];
      const saved = await saveSession({ ...session, messages, plan: sessionPlan, usage, model, title: session.messages.length ? session.title : titleOf(prompt) });
      setSession(saved); setSessions(list => [saved, ...list.filter(s => s.id !== saved.id)]);
      if (workspace.touched.size) await persistProject(workspace.toObject());
      if (out.stopped === 'steps') setNotice(`Se alcanzó el límite de ${LIMITS.steps} pasos. Escribe «continúa» para seguir.`);
      else if (out.stopped === 'length') setNotice('La respuesta se cortó por el límite de longitud. Pide «continúa».');
    } catch (failure) {
      if (!alive.current) return;
      if (failure.name === 'AbortError') setNotice('Detenido.');
      else { setError(failure.message || 'No se pudo completar el turno.'); if (failure.code === 'no_key' || failure.code === 'key_rejected') { setStatus({ configured: false }); setOpen('model'); } }
      // keep what the agent already did to the files
      if (workspace.touched.size) await persistProject(workspace.toObject());
      const partial = { ...session, plan: sessionPlan, usage };
      await saveSession(partial).catch(() => {});
    } finally { if (alive.current) { setRunning(false); setLive([]); abort.current = null; } }
  };

  /* ---------- projects & sessions ---------- */
  const addProject = async () => { const name = window.prompt('Nombre del proyecto', 'Proyecto nuevo'); if (name === null) return; const p = await saveProject(newProject(name.trim())); setProjects(l => [p, ...l]); setProject(p); };
  const renameProject = async () => { const name = window.prompt('Nuevo nombre', project.name); if (!name?.trim()) return; await persistProject(project.files).then(() => saveProject({ ...project, name: name.trim().slice(0, 60) })).then(p => { setProject(p); setProjects(l => [p, ...l.filter(x => x.id !== p.id)]); }); };
  const removeProject = async () => {
    if (!window.confirm(`¿Borrar el proyecto «${project.name}» con sus sesiones y archivos? No se puede deshacer.`)) return;
    await deleteProject(project.id);
    let list = projects.filter(p => p.id !== project.id);
    if (!list.length) list = [await saveProject(newProject('Mi primer proyecto'))];
    setProjects(list); setProject(list[0]);
  };
  const addSession = async () => { const s = await saveSession(newSession(project.id, model)); setSessions(l => [s, ...l]); setSession(s); setLive([]); };
  const removeSession = async id => {
    await deleteSession(id);
    let list = sessions.filter(s => s.id !== id);
    if (!list.length) list = [await saveSession(newSession(project.id, model))];
    setSessions(list); if (session.id === id) setSession(list[0]);
  };

  /* ---------- files panel ---------- */
  const openFile = path => { setCurrent(path); setDraft(ws.read(path) ?? ''); setPanel('files'); };
  const saveDraft = async () => { try { ws.write(current, draft); await persistProject(ws.toObject()); setNotice(`Guardado ${current}.`); } catch (failure) { setError(failure.message); } };
  const createFile = async event => {
    event.preventDefault();
    const path = cleanPath(newName);
    if (!path) { setError('Nombre de archivo no válido (p. ej. docs/notas.md).'); return; }
    try { ws.write(path, ws.read(path) ?? ''); await persistProject(ws.toObject()); setNewName(''); openFile(path); } catch (failure) { setError(failure.message); }
  };
  const removeFile = async () => { if (!current || !window.confirm(`¿Borrar ${current}?`)) return; ws.remove(current); await persistProject(ws.toObject()); setCurrent(''); setDraft(''); };
  const importLocal = async list => {
    let added = 0, skipped = [];
    for (const file of [...list]) {
      const path = cleanPath(file.webkitRelativePath || file.name);
      if (!path || !TEXT_EXT.test(path)) { skipped.push(file.name); continue; }
      try { ws.write(path, await file.text()); added += 1; } catch (failure) { skipped.push(`${file.name} (${failure.message})`); }
    }
    if (added) await persistProject(ws.toObject());
    setNotice(`Importados ${added} archivo(s)${skipped.length ? `; omitidos: ${skipped.slice(0, 5).join(', ')}` : ''}.`);
  };
  const importCloud = async file => {
    const vault = window.HashcodFileVaultTotp;
    if (!vault?.preview) { setError('La verificación de archivos no está lista. Recarga la página.'); return; }
    try {
      const blob = await vault.preview(file);                         // asks for the file's own code
      if (!blob) return;
      ws.write(cleanPath(file.name) || `importado-${file.id}.txt`, await blob.text()); await persistProject(ws.toObject()); setNotice(`Importado ${file.name} desde Files.`);
    } catch (failure) { setError(failure.message || 'No se pudo importar.'); }
  };
  const download = (name, content, type = 'text/plain') => { const url = URL.createObjectURL(new Blob([content], { type: `${type};charset=utf-8` })), a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); };
  const exportProject = () => download(`${project.name.replace(/[^\w-]+/g, '-')}.json`, JSON.stringify({ format: 'hashcod-pi-project', version: 1, name: project.name, files: ws.toObject() }, null, 2), 'application/json');
  const saveToFiles = async () => {
    const stored = await onPublish?.(new File([JSON.stringify({ format: 'hashcod-pi-project', version: 1, name: project.name, files: ws.toObject() }, null, 2)], `${project.name.replace(/[^\w-]+/g, '-')}.json`, { type: 'application/json' }));
    setNotice(stored ? 'Proyecto guardado en Files.' : 'No se guardó. Revisa el aviso de Files.');
  };
  const importProjectFile = async file => {
    try { const data = JSON.parse(await file.text()); if (data?.format !== 'hashcod-pi-project' || typeof data.files !== 'object') throw new Error('No es un proyecto exportado de este espacio.'); const p = newProject(data.name || 'Importado'); const w = new Workspace(); for (const [path, content] of Object.entries(data.files)) w.write(path, content); p.files = w.toObject(); const saved = await saveProject(p); setProjects(l => [saved, ...l]); setProject(saved); setNotice('Proyecto importado.'); }
    catch (failure) { setError(failure instanceof SyntaxError ? 'El archivo no es JSON válido.' : failure.message); }
  };

  const items = useMemo(() => toItems(session?.messages || []), [session?.messages]);
  const shown = running ? [...items, ...live] : items;
  const paths = ws.list();
  const configured = !!status?.configured;

  return createPortal(<div className="htk-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !running) onClose(); }}>
    <motion.section id="d5PiTool" className="htk-shell htk-shell--wide hpx hpi" role="dialog" aria-modal="true" aria-labelledby="hpi-title"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: .985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: reduce ? 0 : .2 }}>
      <header className="htk-header">
        <div className="htk-title-group"><span className="htk-mark"><PiIcon /></span><div><span className="htk-eyebrow">Hashcod · PI</span><h2 id="hpi-title">Espacio de agentes</h2></div></div>
        <button className="htk-icon-button" type="button" aria-label="Cerrar" disabled={running} onClick={onClose}>×</button>
      </header>
      {error && <p className="htk-error" role="alert">{error}</p>}
      {notice && !error && <p className="htk-notice" role="status">{notice}</p>}
      <div className="hpi-body">
        <aside className="hpi-side" aria-label="Proyectos y sesiones">
          <label className="hpi-field"><span>Proyecto</span>
            <select value={project?.id || ''} disabled={running} onChange={event => setProject(projects.find(p => p.id === event.target.value))}>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <div className="hpi-row"><button type="button" className="htk-button" disabled={running} onClick={addProject}>Nuevo</button><button type="button" className="htk-button" disabled={running || !project} onClick={renameProject}>Renombrar</button><button type="button" className="htk-button" disabled={running || !project} onClick={removeProject}>Borrar</button></div>
          <div className="hpi-head"><h3>Sesiones</h3><button type="button" className="htk-button" disabled={running || !project} onClick={addSession}>+ Nueva</button></div>
          <ul className="hpi-sessions" aria-label="Sesiones del proyecto">
            {sessions.map(s => <li key={s.id}><button type="button" aria-current={session?.id === s.id ? 'true' : undefined} disabled={running} onClick={() => { setSession(s); setLive([]); }}><b>{s.title}</b><small>{s.messages.length ? `${s.messages.filter(m => m.role === 'user').length} mensajes` : 'vacía'}</small></button>
              <button type="button" className="hpi-x" aria-label={`Borrar sesión ${s.title}`} disabled={running} onClick={() => removeSession(s.id)}>×</button></li>)}
          </ul>
          <Accordion type="single" collapsible value={open} onValueChange={setOpen} className="hpx-results">
            <AccordionItem value="model">
              <AccordionTrigger showArrow>Modelo y clave<span className="hpx-meta">{configured ? `${status.provider} · ${model || status.model}` : 'Sin conectar'}</span></AccordionTrigger>
              <AccordionContent keepRendered={false}>
                <form className="hpi-key" onSubmit={saveKey}>
                  <label className="hpi-field"><span>Proveedor</span><select value={key.provider} onChange={event => setKey({ ...key, provider: event.target.value, model: PROVIDERS[event.target.value].model })}>{Object.entries(PROVIDERS).map(([id, p]) => <option key={id} value={id}>{p.label}</option>)}</select></label>
                  <label className="hpi-field"><span>Modelo</span><input list="hpi-models" value={key.model} maxLength={100} spellCheck={false} onChange={event => setKey({ ...key, model: event.target.value })} /><datalist id="hpi-models">{PROVIDERS[key.provider].models.map(m => <option key={m} value={m} />)}</datalist></label>
                  <label className="hpi-field"><span>Tu clave de API</span><input type="password" autoComplete="off" spellCheck={false} maxLength={400} placeholder={PROVIDERS[key.provider].hint} value={key.apiKey} onChange={event => setKey({ ...key, apiKey: event.target.value })} /></label>
                  <label className="hpx-check"><Checkbox checked={key.consent} onCheckedChange={value => setKey({ ...key, consent: value === true })} aria-label="Consentimiento" /><span>Autorizo enviar mis mensajes, el contenido de mis archivos de proyecto y los resultados de las herramientas al proveedor elegido. La clave se cifra y se guarda 30 minutos (compartida con el Cuaderno y Diagramas); las llamadas consumen mi cuota. <a href="/privacy#dpa-ia" target="_blank" rel="noopener noreferrer">Uso y privacidad</a>.</span></label>
                  <div className="hpi-row"><button type="submit" className="htk-button htk-button--primary" disabled={busy || !key.apiKey.trim() || !key.consent || !key.model.trim()}>{busy ? 'Validando…' : 'Validar y guardar'}</button>{configured && <button type="button" className="htk-button" onClick={forgetKey}>Olvidar clave</button>}</div>
                </form>
                {configured && <label className="hpi-field"><span>Modelo de esta sesión</span><input list="hpi-models-live" value={model} maxLength={100} spellCheck={false} onChange={event => setModel(event.target.value)} /><datalist id="hpi-models-live">{(PROVIDERS[status.provider]?.models || []).map(m => <option key={m} value={m} />)}</datalist></label>}
              </AccordionContent>
            </AccordionItem>
          </Accordion>
        </aside>

        <main className="hpi-main" aria-label="Conversación">
          <div className="hpi-log" role="log" aria-live="polite">
            {!shown.length && <p className="htk-muted hpi-empty">{configured ? 'Pide algo sobre tu proyecto: «crea un README», «resume los archivos de docs/», «ordena estas notas». El agente lee y edita los archivos del proyecto con sus herramientas.' : 'Conecta tu clave de API (panel «Modelo y clave») para empezar. Es gratis para ti: pagas solo a tu proveedor.'}</p>}
            {shown.map((item, i) => item.kind === 'user' ? <div key={i} className="hpi-msg hpi-msg--user">{item.text}</div>
              : item.kind === 'assistant' ? <div key={i} className="hpi-msg hpi-msg--assistant" style={{ marginLeft: (item.depth || 0) * 16 }}><ReactMarkdown remarkPlugins={[remarkGfm]}>{item.text}</ReactMarkdown></div>
              : <ToolCard key={i} item={item} />)}
            {running && <p className="htk-muted hpi-working" role="status">El agente está trabajando…</p>}
            <div ref={logEnd} />
          </div>
          <form className="hpi-composer" onSubmit={send}>
            <textarea rows={2} maxLength={8000} value={text} disabled={running} placeholder={configured ? 'Escribe una tarea para el agente… (Ctrl+Enter para enviar)' : 'Conecta tu clave para escribir'} aria-label="Mensaje"
              onChange={event => setText(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) send(event); }} />
            {running ? <button type="button" className="htk-button" onClick={() => abort.current?.abort()}>Detener</button> : <button type="submit" className="htk-button htk-button--primary" disabled={!text.trim() || !configured}>Enviar</button>}
          </form>
          {session && (session.usage.input > 0 || session.usage.output > 0) && <small className="htk-muted hpi-usage">Tokens de esta sesión: {session.usage.input.toLocaleString('es')} entrada · {session.usage.output.toLocaleString('es')} salida</small>}
        </main>

        <aside className="hpi-work" aria-label="Panel de trabajo">
          <div className="hpi-tabs" role="tablist">{[['files', `Archivos (${paths.length})`], ['plan', `Plan (${plan.length})`]].map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={panel === id} onClick={() => setPanel(id)}>{label}</button>)}</div>
          {panel === 'files' && <div className="hpi-files">
            <form className="hpi-row" onSubmit={createFile}><input aria-label="Nuevo archivo" placeholder="docs/notas.md" maxLength={200} value={newName} onChange={event => setNewName(event.target.value)} /><button type="submit" className="htk-button" disabled={!newName.trim()}>Crear</button></form>
            <ul className="hpi-tree" aria-label="Archivos del proyecto">{paths.map(p => <li key={p}><button type="button" aria-current={current === p ? 'true' : undefined} onClick={() => openFile(p)}><span>{p}</span><small>{kb(ws.read(p).length)}</small></button></li>)}
              {!paths.length && <li className="htk-muted">Sin archivos: crea uno, impórtalo o pídeselo al agente.</li>}</ul>
            {current && <div className="hpi-editor"><div className="hpi-head"><b title={current}>{current}</b><span className="hpi-row"><button type="button" className="htk-button" disabled={draft === ws.read(current)} onClick={saveDraft}>Guardar</button><button type="button" className="htk-button" onClick={() => download(current.split('/').pop(), ws.read(current) ?? '')}>Descargar</button><button type="button" className="htk-button" onClick={removeFile}>Borrar</button></span></div>
              <textarea aria-label={`Contenido de ${current}`} spellCheck={false} value={draft} maxLength={LIMITS.fileChars} onChange={event => setDraft(event.target.value)} /></div>}
            <div className="hpi-row"><button type="button" className="htk-button" onClick={() => picker.current?.click()}>Importar del equipo</button><button type="button" className="htk-button" onClick={exportProject}>Exportar proyecto</button>{onPublish && <button type="button" className="htk-button" onClick={saveToFiles}>Guardar en Files</button>}</div>
            <input ref={picker} type="file" multiple hidden onChange={event => { const list = event.target.files; if (list?.length === 1 && list[0].name.endsWith('.json') && /proyecto|\.json$/i.test(list[0].name)) { list[0].text().then(t => { if (t.includes('hashcod-pi-project')) importProjectFile(list[0]); else importLocal(list); }); } else if (list?.length) importLocal(list); event.target.value = ''; }} />
            {cloudFiles?.length > 0 && <details className="hpi-cloud"><summary>Importar de Files ({cloudFiles.length})</summary><ul>{cloudFiles.filter(f => TEXT_EXT.test(f.name)).map(f => <li key={f.id}><button type="button" className="htk-button" onClick={() => importCloud(f)}>{f.name}</button></li>)}</ul><small className="htk-muted">Cada archivo pide su código, igual que al abrirlo.</small></details>}
          </div>}
          {panel === 'plan' && <ol className="hpi-plan" aria-label="Plan del agente">{plan.map((step, i) => <li key={i} data-status={step.status}><span className="hpi-dot" aria-hidden="true" /><span>{step.text}</span><small>{STATUS_LABEL[step.status]}</small></li>)}{!plan.length && <li className="htk-muted">El agente escribe aquí su plan cuando la tarea tiene varios pasos.</li>}</ol>}
        </aside>
      </div>
      <footer className="htk-footer"><span className="htk-muted">Inspirado en <a href="https://github.com/vastsa/PI-Desktop" target="_blank" rel="noopener noreferrer">PI-Desktop</a> (LGPL-3.0). El agente solo trabaja dentro de tu proyecto, guardado en este navegador; sin terminal ni acceso a tu equipo. Usas tu propia clave de API.</span></footer>
    </motion.section>
  </div>, document.body);
}
