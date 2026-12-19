// Chat de IA de la página de comienzo (docs/AI_CHAT.md). Al tocar una IA de la barra lateral (SideNav.jsx) se abre esta
// pantalla, con la forma de la vista amplia del editor de código y el color de esa IA. Funciona con la clave de la propia persona
// (se guarda solo en su navegador) a través del relevo de Hashcod (ai-relay/), que no la guarda. Componentes de IA de KokonutUI
// (MIT, kokonutui.com) adaptados a la plataforma: AI Input Selector (redactor), AI Model Selector, AI Context Meter, AI State Loading
// y AI Tool Calls (pasos del agente), AI Tool Approval + AI Diff Review (aprobar cambios en archivos) y AI Inline Citations (fuentes).
import React from 'react';
import { createPortal } from 'react-dom';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  Cancel01Icon, Key01Icon, PencilEdit02Icon, ArrowUp02Icon, SquareIcon, Folder01Icon, CheckmarkCircle02Icon, Loading03Icon, Alert02Icon,
  ArrowDown01Icon, Copy01Icon, LinkSquare02Icon, Tick02Icon, ViewIcon, ViewOffSlashIcon, AiBrain01Icon, FileEditIcon, FileAddIcon, FileViewIcon,
} from '@hugeicons/core-free-icons';
import Popover from '../code-editor/Popover';
import { loadCore } from '../CodeEditor';
import { AI_PROVIDERS, AI_BY_ID, logoUrl, contextLimit } from './providers';
import { listModels, RelayError } from './relay';
import { runAgent } from './agent';
import { hunks } from './diff';
import { editorReady } from './editor-bridge';
import './ai-chat.css';

const Icon = ({ icon, size = 16 }) => <HugeiconsIcon icon={icon} size={size} strokeWidth={1.8} aria-hidden="true" />;
const STORE = id => `hashcodAiChat:v1:${id}`, KEY = id => `hashcodAiKey:${id}`, MODELS = id => `hashcodAiModels:${id}`;
const uid = () => Math.random().toString(36).slice(2, 10);
const fmt = n => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)} M` : n >= 1000 ? `${(n / 1000).toFixed(n >= 1e4 ? 0 : 1)} mil` : String(n));

// ── Claves y conversaciones: solo en este navegador ─────────────────────────────────────────────────────────────────────────────
function readKey(id) { try { return sessionStorage.getItem(KEY(id)) || localStorage.getItem(KEY(id)) || ''; } catch { return ''; } }
function saveKey(id, key, remember) {
  try {
    sessionStorage.removeItem(KEY(id)); localStorage.removeItem(KEY(id));
    if (key) (remember ? localStorage : sessionStorage).setItem(KEY(id), key);
  } catch { /* sin almacenamiento: la clave vive solo mientras la pestaña esté abierta */ }
}
function readConv(p) {
  try {
    const d = JSON.parse(localStorage.getItem(STORE(p.id)) || 'null');
    if (d && Array.isArray(d.items) && Array.isArray(d.messages)) return { model: d.model || p.models[0], items: d.items, messages: d.messages, usage: d.usage || null, tools: d.tools !== false };
  } catch { /* datos rotos: se empieza de cero */ }
  return { model: p.models[0], items: [], messages: [], usage: null, tools: true };
}
function saveConv(id, c) {
  try {
    // Lo que se guarda no lleva los pasos a medias ni las aprobaciones pendientes.
    const items = c.items.filter(i => !(i.kind === 'step' && (i.status === 'waiting' || i.status === 'running'))).map(i => (i.kind === 'assistant' ? { ...i, streaming: false } : i));
    const data = JSON.stringify({ model: c.model, items: items.slice(-300), messages: c.messages.slice(-300), usage: c.usage, tools: c.tools });
    if (data.length < 3 * 1024 * 1024) localStorage.setItem(STORE(id), data);
  } catch { /* sin espacio: la conversación sigue en pantalla */ }
}

// ── Markdown de las respuestas (el mismo renderizado saneado de la vista previa del editor) ─────────────────────────────────────
function Markdown({ text, streaming }) {
  const [html, setHtml] = React.useState(null);
  React.useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      loadCore().then(core => core.tools.renderMarkdown(text, { readOnly: true })).then(h => { if (live) setHtml(h); }).catch(() => { if (live) setHtml(null); });
    }, streaming ? 90 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [text, streaming]);
  if (html === null) return <div className="hai-md is-plain">{text}</div>;
  return <div className={`hai-md hce-md${streaming ? ' is-streaming' : ''}`} dangerouslySetInnerHTML={{ __html: html }} />;
}

// ── Selector de modelo (AI Model Selector) ──────────────────────────────────────────────────────────────────────────────────────
function ModelPill({ p, model, models, loading, error, onPick }) {
  const ref = React.useRef(null);
  const [open, setOpen] = React.useState(false);
  const [custom, setCustom] = React.useState('');
  const list = [...new Set([model, ...models])];
  return <>
    <button ref={ref} type="button" className="hai-pill" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(v => !v)} title="Modelo">
      <span className="hai-pill-dot" aria-hidden="true" /><span className="hai-pill-text">{model}</span><Icon icon={ArrowDown01Icon} size={13} />
    </button>
    {open && <Popover anchor={ref} onClose={() => setOpen(false)} label="Modelo" width={300} className="hai-pop" keepTab>
      <p className="hce-create-group">{loading ? 'Cargando los modelos de tu cuenta…' : error ? 'Modelos de partida' : `Modelos de tu cuenta de ${p.by}`}</p>
      {error && <p className="hai-pop-note">{error}</p>}
      <div className="hai-model-list">
        {list.map(m => <button key={m} type="button" role="menuitemradio" aria-checked={m === model} tabIndex={-1} className="hce-create-item hai-model" onClick={() => { onPick(m); setOpen(false); }}>
          <span className="hai-radio" aria-hidden="true" /><span className="hai-model-name">{m}</span>
        </button>)}
      </div>
      <form className="hai-custom" onSubmit={e => { e.preventDefault(); const v = custom.trim(); if (/^[A-Za-z0-9._:/@+-]{1,160}$/.test(v)) { onPick(v); setOpen(false); } }}>
        <input value={custom} onChange={e => setCustom(e.target.value)} placeholder="Otro modelo (su id exacto)" aria-label="Otro modelo" spellCheck={false} autoComplete="off" />
        <button type="submit" className="hai-mini" disabled={!custom.trim()}>Usar</button>
      </form>
    </Popover>}
  </>;
}

// ── Medidor de contexto (AI Context Meter) ──────────────────────────────────────────────────────────────────────────────────────
function ContextMeter({ model, usage, estimate, onNew }) {
  const ref = React.useRef(null);
  const [open, setOpen] = React.useState(false);
  const limit = contextLimit(model) as number, used = usage ? usage.input + usage.output : estimate, pct = Math.min(1, used / limit);
  const tone = pct > 0.9 ? 'is-full' : pct > 0.7 ? 'is-high' : '';
  const R = 7, C = 2 * Math.PI * R;
  return <>
    <button ref={ref} type="button" className={`hai-pill hai-meter ${tone}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(v => !v)}
      title={`Contexto usado: ${Math.round(pct * 100)} %`} aria-label={`Contexto usado: ${Math.round(pct * 100)} por ciento`}>
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r={R} className="hai-meter-track" /><circle cx="9" cy="9" r={R} className="hai-meter-fill" strokeDasharray={C} strokeDashoffset={C * (1 - pct)} transform="rotate(-90 9 9)" /></svg>
      <span>{Math.round(pct * 100)}%</span>
    </button>
    {open && <Popover anchor={ref} onClose={() => setOpen(false)} role="dialog" label="Contexto" width={280} className="hai-pop" focusFirst="button">
      <p className="hce-create-group">Contexto de la conversación</p>
      <div className="hai-meter-detail">
        <p><b>{usage ? '' : '≈ '}{fmt(used)}</b> de {fmt(limit)} tokens</p>
        <div className="hai-meter-bar"><i style={{ width: `${Math.max(1, pct * 100)}%` }} /></div>
        <p className="hai-pop-note">{usage ? `Última respuesta: ${fmt(usage.input)} de entrada y ${fmt(usage.output)} de salida.` : 'Aproximado hasta la primera respuesta (≈ 4 caracteres por token).'} Límite aproximado de {model}.</p>
        {pct > 0.7 && <button type="button" className="hai-mini hai-mini--block" onClick={() => { setOpen(false); onNew(); }}>Empezar una conversación nueva</button>}
      </div>
    </Popover>}
  </>;
}

// ── Pasos del agente y aprobación de cambios (AI Tool Calls / AI Tool Approval / AI Diff Review) ──────────────────────────────────
function stepLabel(call, change) {
  let args: any = {};
  try { args = JSON.parse(call.arguments || '{}'); } catch { /* argumentos rotos: el paso lo dice */ }
  const name = change?.name || args.name;
  return { list_files: 'Mirando los archivos del editor', read_file: `Leyendo «${name}»`, write_file: change?.created ? `Crear «${name}»` : `Reescribir «${name}»`, edit_file: `Editar «${name}»` }[call.name] || call.name;
}
const STEP_ICON = { list_files: FileViewIcon, read_file: FileViewIcon, write_file: FileAddIcon, edit_file: FileEditIcon };

function DiffView({ before, after }) {
  const h = React.useMemo(() => hunks(before, after), [before, after]);
  return <div className="hai-diff" role="group" aria-label="Diferencias">
    {h.blocks.length === 0 && <p className="hai-diff-empty">Sin cambios.</p>}
    {h.blocks.map((b, i) => <div key={i} className="hai-diff-block">
      {b.lines.map((l, j) => <div key={j} className={`hai-diff-line is-${l.type === '+' ? 'add' : l.type === '-' ? 'del' : 'ctx'}`}>
        <span className="hai-diff-num">{l.old ?? ''}</span><span className="hai-diff-num">{l.new ?? ''}</span><span className="hai-diff-sign" aria-hidden="true">{l.type === ' ' ? '' : l.type}</span><code>{l.text || ' '}</code>
      </div>)}
    </div>)}
  </div>;
}

function Step({ item, onDecide }) {
  const { call, status, change, detail } = item;
  const label = stepLabel(call, change);
  const stats = change ? hunks(change.before, change.after) : null;
  const icon = status === 'done' ? CheckmarkCircle02Icon : status === 'error' || status === 'rejected' ? Alert02Icon : status === 'running' ? Loading03Icon : STEP_ICON[call.name] || FileViewIcon;
  return <div className={`hai-step is-${status}`} data-step={call.name}>
    <div className="hai-step-row">
      <span className={`hai-step-icon${status === 'running' ? ' is-spin' : ''}`}><Icon icon={icon} size={15} /></span>
      <span className="hai-step-label">{label}</span>
      {stats && <span className="hai-step-stats"><b className="is-add">+{stats.added}</b> <b className="is-del">−{stats.removed}</b>{change.created && <em>nuevo</em>}</span>}
      <span className="hai-step-status">{{ running: 'en curso', done: 'hecho', error: 'error', rejected: 'rechazado', waiting: 'espera tu aprobación' }[status]}</span>
    </div>
    {detail && status === 'error' && <p className="hai-step-detail">{detail}</p>}
    {change && (status === 'waiting' || status === 'done') && <DiffView before={change.before} after={change.after} />}
    {status === 'waiting' && <div className="hai-approve">
      <p>{change.created ? 'La IA quiere crear este archivo en el editor.' : 'La IA quiere cambiar este archivo del editor.'} ¿Lo apruebas?</p>
      <button type="button" className="hai-btn" onClick={() => onDecide(item.id, false)}>Rechazar</button>
      <button type="button" className="hai-btn hai-btn--accent" onClick={() => onDecide(item.id, true)} data-approve="true"><Icon icon={Tick02Icon} size={14} />Aprobar cambio</button>
    </div>}
  </div>;
}

function Sources({ list }) {
  const [open, setOpen] = React.useState(false);
  return <div className="hai-sources">
    <button type="button" className="hai-sources-toggle" aria-expanded={open} onClick={() => setOpen(v => !v)}><Icon icon={LinkSquare02Icon} size={13} />{list.length} {list.length === 1 ? 'fuente' : 'fuentes'}<Icon icon={ArrowDown01Icon} size={12} /></button>
    {open && <ol>{list.map((s, i) => { let host = s.url; try { host = new URL(s.url).hostname.replace(/^www\./, ''); } catch { /* url rara: se muestra tal cual */ }
      return <li key={s.url}><span className="hai-src-num">{i + 1}</span><a href={s.url} target="_blank" rel="noopener noreferrer nofollow">{s.title || host}</a><small>{host}</small></li>; })}</ol>}
  </div>;
}

// ── Pantalla de la clave (conectar la IA) ───────────────────────────────────────────────────────────────────────────────────────
function KeySetup({ p, onSaved, onCancel, hadKey }) {
  const [key, setKey] = React.useState('');
  const [show, setShow] = React.useState(false);
  const [remember, setRemember] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState(null);
  const submit = async e => {
    e.preventDefault();
    const k = key.trim();
    if (k.length < 8) { setError({ text: 'Pega tu clave completa.' }); return; }
    setBusy(true); setError(null);
    try {
      const r = await listModels(p.id, k);
      saveKey(p.id, k, remember);
      onSaved(k, r.models || []);
    } catch (err) {
      setError({ text: err.message, detail: err.detail });
    } finally { setBusy(false); }
  };
  return <form className="hai-key" onSubmit={submit}>
    <span className="hai-key-logo"><img src={logoUrl(p.id)} alt="" width="34" height="34" /></span>
    <h3>Conecta {p.name}</h3>
    <p className="hai-key-lead">Usa tu propia {p.keyName}. Se guarda solo en este navegador; Hashcod la usa para enviar tus mensajes a {p.by} y no la guarda.</p>
    <ol className="hai-key-steps">
      <li><span>1</span><p>Crea tu clave en <a href={p.keyUrl} target="_blank" rel="noopener noreferrer">{new URL(p.keyUrl).hostname}<Icon icon={LinkSquare02Icon} size={12} /></a></p></li>
      <li><span>2</span><p>Pégala aquí y comprueba que funciona.</p></li>
    </ol>
    <label className="hai-key-field">
      <Icon icon={Key01Icon} size={15} />
      <input type={show ? 'text' : 'password'} value={key} onChange={e => setKey(e.target.value)} placeholder={p.keyHint || 'Tu clave'} aria-label={`Tu ${p.keyName}`} autoComplete="off" spellCheck={false} autoFocus />
      <button type="button" className="hai-icon" onClick={() => setShow(v => !v)} aria-label={show ? 'Ocultar la clave' : 'Mostrar la clave'}><Icon icon={show ? ViewOffSlashIcon : ViewIcon} size={15} /></button>
    </label>
    <label className="hai-check"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} /> Recordarla en este navegador (si no, se borra al cerrar la pestaña)</label>
    {error && <div className="hai-error" role="alert"><b>{error.text}</b>{error.detail && <small>{p.by} dijo: {error.detail}</small>}</div>}
    <div className="hai-key-actions">
      {hadKey && <button type="button" className="hai-btn" onClick={onCancel}>Cancelar</button>}
      <button type="submit" className="hai-btn hai-btn--accent" disabled={busy}>{busy ? 'Comprobando…' : `Conectar ${p.name}`}</button>
    </div>
  </form>;
}

// ── Redactor (AI Input Selector) ────────────────────────────────────────────────────────────────────────────────────────────────
function Composer({ p, busy, tools, onTools, onSend, onStop, lastUser }) {
  const [text, setText] = React.useState('');
  const ref = React.useRef(null);
  React.useLayoutEffect(() => { const t = ref.current; if (t) { t.style.height = 'auto'; t.style.height = `${Math.min(220, t.scrollHeight)}px`; } }, [text]);
  React.useEffect(() => { ref.current?.focus(); }, [p.id]);
  const send = () => { const v = text.trim(); if (!v || busy) return; onSend(v); setText(''); };
  const onKey = e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
    else if (e.key === 'ArrowUp' && !text && lastUser) { e.preventDefault(); setText(lastUser); }
    else if (e.key === 'Escape' && busy) { e.preventDefault(); e.stopPropagation(); onStop(); }
  };
  return <div className="hai-compose">
    <div className="hai-compose-box">
      <textarea ref={ref} rows={1} value={text} onChange={e => setText(e.target.value)} onKeyDown={onKey} placeholder={`Escribe a ${p.name}…`} aria-label={`Mensaje para ${p.name}`} />
      <div className="hai-compose-row">
        {p.tools && <button type="button" className={`hai-chip${tools ? ' is-on' : ''}`} aria-pressed={tools} onClick={onTools} title={editorReady() ? 'El agente puede leer los archivos del MCSI skill-creation y proponerte cambios' : 'El MCSI skill-creation no está en esta página'}>
          <Icon icon={Folder01Icon} size={14} />Archivos del editor</button>}
        <span className="hai-compose-hint">Enter envía · Shift+Enter, nueva línea{busy ? ' · Esc detiene' : ''}</span>
        <button type="button" className={`hai-send${busy ? ' is-stop' : ''}`} onClick={busy ? onStop : send} disabled={!busy && !text.trim()} aria-label={busy ? 'Detener' : 'Enviar'} data-send="true">
          <Icon icon={busy ? SquareIcon : ArrowUp02Icon} size={busy ? 13 : 17} />
        </button>
      </div>
    </div>
  </div>;
}

// ── La pantalla ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
function ChatScreen({ p, onClose }) {
  const [conv, setConv] = React.useState(() => readConv(p));
  const [key, setKey] = React.useState(() => readKey(p.id));
  const [editingKey, setEditingKey] = React.useState(false);
  const [models, setModels] = React.useState(() => { try { return JSON.parse(sessionStorage.getItem(MODELS(p.id)) || 'null') || p.models; } catch { return p.models; } });
  const [modelsState, setModelsState] = React.useState({ loading: false, error: '' });
  const [busy, setBusy] = React.useState(false);
  const [copied, setCopied] = React.useState(null);
  const abort = React.useRef(null), approvals = React.useRef(new Map()), body = React.useRef(null), convRef = React.useRef(conv);
  convRef.current = conv;
  React.useEffect(() => { saveConv(p.id, conv); }, [conv, p.id]);
  const update = fn => setConv(c => { const n = fn(c); convRef.current = n; return n; });

  // Modelos reales de la cuenta (una vez por pestaña).
  React.useEffect(() => {
    if (!key || sessionStorage.getItem(MODELS(p.id))) return undefined;
    const ctl = new AbortController();
    setModelsState({ loading: true, error: '' });
    listModels(p.id, key, ctl.signal).then(r => {
      if (r.listed) { setModels(r.models); try { sessionStorage.setItem(MODELS(p.id), JSON.stringify(r.models)); } catch { /* sin almacenamiento */ } }
      setModelsState({ loading: false, error: r.listed ? '' : `${p.by} no da la lista: se muestran los de partida.` });
    }).catch(e => { if (e.name !== 'AbortError') setModelsState({ loading: false, error: e.message }); });
    return () => ctl.abort();
  }, [key, p.id, p.by]);

  // Bajar al final mientras llega la respuesta (si ya estabas abajo).
  React.useEffect(() => {
    const el = body.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 160) el.scrollTop = el.scrollHeight;
  }, [conv.items]);

  const estimate = Math.ceil(conv.messages.reduce((n, m) => n + (m.content || '').length + (m.tool_calls || []).reduce((k, c) => k + c.arguments.length, 0), 0) / 4);
  const newChat = () => { if (busy) stop(); update(c => ({ ...c, items: [], messages: [], usage: null })); };
  const stop = () => {
    abort.current?.abort();
    for (const [, resolve] of approvals.current) resolve(false);
    approvals.current.clear();
  };
  const decide = (id, ok) => { const r = approvals.current.get(id); if (r) { approvals.current.delete(id); r(ok); } };

  const send = async text => {
    const userMsg = { role: 'user', content: text };
    let assistantId = uid();
    update(c => ({ ...c, items: [...c.items, { kind: 'user', id: uid(), text }, { kind: 'assistant', id: assistantId, text: '', reasoning: '', streaming: true }], messages: [...c.messages, userMsg] }));
    const ctl = new AbortController();
    abort.current = ctl;
    setBusy(true);
    const patchAssistant = fn => update(c => ({ ...c, items: c.items.map(i => (i.id === assistantId ? { ...i, ...fn(i) } : i)) }));
    let afterTools = false;
    const startNewAssistant = () => {
      if (!afterTools) return;
      afterTools = false;
      patchAssistant(() => ({ streaming: false }));
      assistantId = uid();
      update(c => ({ ...c, items: [...c.items, { kind: 'assistant', id: assistantId, text: '', reasoning: '', streaming: true }] }));
    };
    try {
      const withTools = p.tools && convRef.current.tools && editorReady();
      const result = await runAgent({
        provider: p, model: convRef.current.model, key, messages: convRef.current.messages, withTools, signal: ctl.signal,
        hooks: {
          onText: t => { startNewAssistant(); patchAssistant(i => ({ text: i.text + t })); },
          onReasoning: t => { startNewAssistant(); patchAssistant(i => ({ reasoning: (i.reasoning || '') + t })); },
          onCitations: list => patchAssistant(() => ({ sources: list })),
          onUsage: u => update(c => ({ ...c, usage: u })),
          onStep: s => update(c => {
            const exists = c.items.some(i => i.id === s.id);
            const item = { kind: 'step', ...s };
            return { ...c, items: exists ? c.items.map(i => (i.id === s.id ? { ...i, ...item } : i)) : [...c.items, item] };
          }),
          onToolResult: () => { afterTools = true; },
          approve: change => new Promise(resolve => { approvals.current.set(change.id, resolve); }),
        },
      });
      update(c => ({ ...c, messages: result.messages }));
      if (result.finish === 'length') update(c => ({ ...c, items: [...c.items, { kind: 'note', id: uid(), text: 'La respuesta se cortó por su largo máximo. Pide «continúa» para seguir.' }] }));
      if (result.finish === 'rounds') update(c => ({ ...c, items: [...c.items, { kind: 'note', id: uid(), text: 'El agente llegó a 10 pasos seguidos y se detuvo. Dile cómo seguir.' }] }));
    } catch (e) {
      if (e.name === 'AbortError') {
        update(c => ({ ...c, items: [...c.items, { kind: 'note', id: uid(), text: 'Detenido.' }] }));
      } else {
        const keyProblem = e instanceof RelayError && e.keyProblem;
        update(c => ({ ...c, items: [...c.items, { kind: 'error', id: uid(), text: e.message || 'No se pudo hablar con la IA.', detail: e.detail || '', keyProblem }] }));
      }
      // El mensaje que falló no queda en el contexto (se puede reintentar).
      update(c => ({ ...c, messages: c.messages[c.messages.length - 1] === userMsg ? c.messages.slice(0, -1) : c.messages }));
    } finally {
      patchAssistant(() => ({ streaming: false }));
      update(c => ({ ...c, items: c.items.filter(i => !(i.kind === 'assistant' && !i.text && !i.reasoning && !i.sources && !i.streaming)) }));
      abort.current = null;
      approvals.current.clear();
      setBusy(false);
    }
  };
  React.useEffect(() => () => stop(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const copy = async (id, text) => { try { await navigator.clipboard.writeText(text); setCopied(id); setTimeout(() => setCopied(null), 1500); } catch { /* sin portapapeles */ } };
  const lastUser = [...conv.items].reverse().find(i => i.kind === 'user')?.text || '';
  const suggestions = p.tools && editorReady()
    ? ['Explícame el archivo abierto del editor', 'Crea un README.md para mi proyecto', 'Busca errores en mis archivos']
    : ['Explícame un concepto paso a paso', 'Ayúdame a escribir un correo', 'Resume un texto largo'];
  const needKey = !key || editingKey;

  return <div className="hai" role="dialog" aria-modal="true" aria-label={`Chat con ${p.name}`} style={{ '--ai': p.color, '--ai-on': p.on, '--ai-grad': p.gradient || p.color } as React.CSSProperties} data-ai={p.id}>
    <header className="hai-head">
      <span className="hai-brand"><span className="hai-brand-logo"><img src={logoUrl(p.id)} alt="" width="22" height="22" /></span><span className="hai-brand-text"><b>{p.name}</b><small>{p.by}</small></span></span>
      {!needKey && <div className="hai-head-tools">
        <ModelPill p={p} model={conv.model} models={models} loading={modelsState.loading} error={modelsState.error} onPick={m => update(c => ({ ...c, model: m, usage: null }))} />
        <ContextMeter model={conv.model} usage={conv.usage} estimate={estimate} onNew={newChat} />
      </div>}
      <span className="hai-head-spacer" />
      {!needKey && <button type="button" className="hai-icon" onClick={newChat} aria-label="Conversación nueva" title="Conversación nueva"><Icon icon={PencilEdit02Icon} /></button>}
      {!needKey && <button type="button" className="hai-icon" onClick={() => setEditingKey(true)} aria-label="Cambiar la clave" title="Cambiar la clave"><Icon icon={Key01Icon} /></button>}
      <button type="button" className="hai-icon" onClick={onClose} aria-label="Cerrar el chat" title="Cerrar (Esc)"><Icon icon={Cancel01Icon} /></button>
    </header>
    <div className="hai-line" aria-hidden="true" />
    {needKey
      ? <div className="hai-body"><KeySetup p={p} hadKey={Boolean(key)} onCancel={() => setEditingKey(false)} onSaved={(k, list) => { setKey(k); setEditingKey(false); if (list.length) { setModels(list); try { sessionStorage.setItem(MODELS(p.id), JSON.stringify(list)); } catch { /* sin almacenamiento */ } } }} /></div>
      : <>
        <div ref={body} className="hai-body" aria-live="polite">
          {conv.items.length === 0 && <div className="hai-empty">
            <span className="hai-empty-logo"><img src={logoUrl(p.id)} alt="" width="40" height="40" /></span>
            <h3>¿En qué te ayudo?</h3>
            <p>Estás hablando con {p.name} ({conv.model}) con tu propia clave.</p>
            <div className="hai-suggest">{suggestions.map(s => <button key={s} type="button" onClick={() => send(s)} disabled={busy}>{s}</button>)}</div>
          </div>}
          <div className="hai-thread">
            {conv.items.map(i => {
              if (i.kind === 'user') return <div key={i.id} className="hai-msg is-user"><div className="hai-bubble">{i.text}</div></div>;
              if (i.kind === 'step') return <Step key={i.id} item={i} onDecide={decide} />;
              if (i.kind === 'note') return <p key={i.id} className="hai-note">{i.text}</p>;
              if (i.kind === 'error') return <div key={i.id} className="hai-error" role="alert"><b>{i.text}</b>{i.detail && <small>{p.by} dijo: {i.detail}</small>}{i.keyProblem && <button type="button" className="hai-mini" onClick={() => setEditingKey(true)}>Cambiar la clave</button>}</div>;
              return <div key={i.id} className={`hai-msg is-ai${i.streaming ? ' is-streaming' : ''}`}>
                <span className="hai-avatar"><img src={logoUrl(p.id)} alt="" width="16" height="16" /></span>
                <div className="hai-ai">
                  {i.reasoning && <details className="hai-reason"><summary><Icon icon={AiBrain01Icon} size={13} />Razonamiento</summary><p>{i.reasoning}</p></details>}
                  {i.text ? <Markdown text={i.text} streaming={i.streaming} /> : i.streaming && <span className="hai-typing" aria-label={`${p.name} está escribiendo`}><i /><i /><i /></span>}
                  {i.sources?.length > 0 && <Sources list={i.sources} />}
                  {!i.streaming && i.text && <button type="button" className="hai-copy" onClick={() => copy(i.id, i.text)} aria-label="Copiar la respuesta">{copied === i.id ? <Icon icon={Tick02Icon} size={13} /> : <Icon icon={Copy01Icon} size={13} />}</button>}
                </div>
              </div>;
            })}
          </div>
        </div>
        <Composer p={p} busy={busy} tools={conv.tools} onTools={() => update(c => ({ ...c, tools: !c.tools }))} onSend={send} onStop={stop} lastUser={lastUser} />
      </>}
  </div>;
}

export default function AiChat() {
  const [openId, setOpenId] = React.useState(null);
  React.useEffect(() => {
    const onOpen = e => { const id = e.detail?.id; if (AI_BY_ID[id]) setOpenId(id); };
    window.addEventListener('hashcod:ai-orbit', onOpen);
    return () => window.removeEventListener('hashcod:ai-orbit', onOpen);
  }, []);
  React.useEffect(() => {
    try { window.dispatchEvent(new CustomEvent('hashcod:ai-chat', { detail: { open: openId } })); } catch { /* navegador viejo */ }
    if (!openId) return undefined;
    const onKey = e => { if (e.key === 'Escape' && !document.querySelector('.hce-create') && !e.defaultPrevented) setOpenId(null); };
    window.addEventListener('keydown', onKey);
    const html = document.documentElement, prev = html.style.overflow; html.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); html.style.overflow = prev; };
  }, [openId]);
  if (!openId) return null;
  const p = AI_BY_ID[openId];
  return createPortal(<div className="hai-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setOpenId(null); }}>
    <ChatScreen key={p.id} p={p} onClose={() => setOpenId(null)} />
  </div>, document.body);
}

export { AI_PROVIDERS };
