// GitDock completo dentro del MCSI (docs/GITDOCK.md): todo lo que hace gitdock, sin gitdock.exe. Bóveda con los modos de memoria de
// LongMemory, lector con sello happier-e2ee (se abre en este navegador), búsqueda BM25, crear y editar con todos los campos, skills,
// contexto para agentes, resumen con actividad, y conectar la app de escritorio. Lo guardado sin red espera en una bandeja y se sube
// solo cuando vuelve la conexión, sin pisar cambios ajenos (base_sha256).
// Ventana con navegación lateral, cabecera con estado en vivo y lector a dos columnas, adaptada de los paneles y dashboards de
// Watermelon UI y de los estados vacío/cargando/error de Beautiful UI; tokens zinc del editor, modo oscuro, «reducir movimiento».
import React from 'react';
import { createPortal } from 'react-dom';
import MarkdownGitDockIcon from '../MarkdownGitDockIcon';
import { call, outboxList, outboxAdd, outboxRemove, outboxFlush } from './api.mjs';
import { unsealText, isSealed } from './seal.mjs';
import { CATEGORIES, MODES, catLabel, modeLabel, privacyLabel, reasonText, ago, kb, num, CopyButton, download, GateChip, Lock, gitdockTitle } from './shared';
import GitDockForm, { emptyDraft, draftFrom } from './GitDockForm';
import { SearchTab, SkillsTab, ContextTab, ActivityTab } from './GitDockTools';
import Connect from './Connect';
import './gitdock.css';

const I = d => <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const TABS: [string, string, React.ReactNode][] = [
  ['vault', 'Bóveda', I(<><path d="M4 5h16v14H4z" /><path d="M4 9h16M9 13h6" /></>)],
  ['search', 'Buscar', I(<><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>)],
  ['new', 'Nuevo', I(<path d="M12 5v14M5 12h14" />)],
  ['skills', 'Skills', I(<path d="M13 3 4 14h7l-1 7 9-11h-7z" />)],
  ['context', 'Contexto IA', I(<><path d="M4 6h16M4 12h10M4 18h7" /><path d="m17 15 3 3-3 3" /></>)],
  ['activity', 'Resumen', I(<><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></>)],
  ['connect', 'Conectar', I(<><path d="M9 15 15 9" /><path d="M11 6.5 13 4.5a4 4 0 0 1 5.7 5.7l-2 2M13 17.5l-2 2a4 4 0 0 1-5.7-5.7l2-2" /></>)],
];

function useOnline() {
  const [on, setOn] = React.useState(typeof navigator === 'undefined' ? true : navigator.onLine !== false);
  React.useEffect(() => {
    const up = () => setOn(true), down = () => setOn(false);
    window.addEventListener('online', up); window.addEventListener('offline', down);
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); };
  }, []);
  return on;
}

// ---- lector: el recurso con su compuerta, metadatos, Markdown pintado (saneado) y el sello que se abre aquí
function Reader({ id, mode, asOf, renderMarkdown, onBack, onEdit, onOpen, onToast, onDeleted, version, act, busy }) {
  const [s, setS] = React.useState<any>({ status: 'loading' });
  const [view, setView] = React.useState('read');           // read | raw
  const [html, setHtml] = React.useState('');
  const [pass, setPass] = React.useState('');
  const [open, setOpen] = React.useState(null);              // texto abierto del sello (solo en memoria)
  const [sealErr, setSealErr] = React.useState('');
  const [confirm, setConfirm] = React.useState(false);
  React.useEffect(() => { setOpen(null); setPass(''); setSealErr(''); setConfirm(false); setView('read'); }, [id]);
  React.useEffect(() => {
    let live = true;
    setS(x => (x.data?.frontmatter.id === id ? x : { status: 'loading' }));
    call({ action: 'get', id, mode: mode || 'strict', as_of: asOf || '' }).then(d => live && setS({ status: 'ready', data: d.resource }), e => live && setS({ status: 'error', error: e.message }));
    return () => { live = false; };
  }, [id, mode, asOf, version]);
  const r = s.data, fm = r?.frontmatter;
  const shown = open ?? r?.body ?? '';
  React.useEffect(() => {
    let live = true; setHtml('');
    if (!r || !renderMarkdown || (isSealed(shown) && open === null)) return undefined;
    renderMarkdown(shown).then(h => live && setHtml(h), () => live && setHtml(''));
    return () => { live = false; };
  }, [shown, r, renderMarkdown, open]);

  if (s.status === 'loading') return <div className="hgdw-reader" aria-busy="true"><span className="hgd-sr" role="status">Abriendo…</span>{[60, 92, 84, 70].map(w => <span key={w} className="hgd-skel" style={{ width: `${w}%` }} aria-hidden="true" />)}</div>;
  if (s.status === 'error') return <div className="hgdw-reader"><button type="button" className="hgd-btn hgd-btn--ghost hgdw-back" onClick={onBack}>← Volver</button><p className="hgd-note" role="alert">{s.error}</p></div>;
  const sealed = isSealed(r.body);
  const unseal = async e => {
    e.preventDefault(); setSealErr('');
    try { setOpen(await unsealText(r.body, pass)); setPass(''); } catch (err) { setSealErr(err.message); }
  };
  const meta = [
    ['Id', <code key="i">{fm.id}</code>], ['Lenguaje', fm.language], ['Origen', fm.source_repo], ['Modo de memoria', modeLabel(fm.recall_mode)], ['Privacidad', privacyLabel(fm.privacy_level)],
    ['Confianza', String(fm.confidence).replace('.', ',')], ['Fuente verificada', fm.grounded ? 'Sí' : 'No'], ['Exige fuente', fm.requires_grounding ? 'Sí' : 'No'],
    ...(fm.valid_from ? [['Válido desde', new Date(fm.valid_from).toLocaleString('es-DO', { timeZone: 'UTC' }) + ' UTC']] : []),
    ...(fm.valid_to ? [['Válido hasta', new Date(fm.valid_to).toLocaleString('es-DO', { timeZone: 'UTC' }) + ' UTC']] : []),
    ...(fm.superseded_by ? [['Reemplazado por', <code key="s">{fm.superseded_by}</code>]] : []),
    ['Tamaño', kb(fm.bytes ?? new Blob([r.body]).size)], ['Actualizado', ago(fm.updated_at)], ['sha256', <code key="h" title={fm.sha256}>{fm.sha256.slice(0, 16)}…</code>],
  ];
  return <article className="hgdw-reader" aria-labelledby="hgdw-reader-title" data-gitdock="reader">
    <button type="button" className="hgd-btn hgd-btn--ghost hgdw-back" onClick={onBack}>← Volver</button>
    <header className="hgdw-reader-head">
      <div className="hgdw-chips"><span className="hgdw-chip">{catLabel(fm.category)}</span><GateChip gate={r.gate_decision} />{sealed && <span className="hgdw-chip is-lock"><Lock size={10} /> {open !== null ? 'abierto aquí' : 'sellado'}</span>}</div>
      <h3 id="hgdw-reader-title">{fm.title}</h3>
      {r.gate_decision && <p className="hgdw-why">{r.gate_decision.reasons.map(reasonText).join(' · ')}</p>}
      {fm.tags?.length > 0 && <span className="hgdw-tags">{fm.tags.map(t => <span key={t}>#{t}</span>)}</span>}
      {fm.source_url && /^https:\/\//i.test(fm.source_url) && <a className="hgdw-link" href={fm.source_url} target="_blank" rel="noopener noreferrer nofollow">{fm.source_url.replace(/^https:\/\//, '')} ↗</a>}
    </header>
    <div className="hgdw-actions">
      <button type="button" className="hgd-btn" data-gitdock="edit" onClick={() => onEdit(draftFrom(fm, open ?? r.body, open !== null ? { seal: true } : {}))}>Editar</button>
      <button type="button" className="hgd-btn" onClick={() => { if (onOpen?.(fm.id + '.md', shown)) onToast?.(`Abierto en el editor: «${fm.title}».`); }}>Abrir en el editor</button>
      <CopyButton text={shown} label="Copiar texto" />
      <button type="button" className="hgd-btn hgd-btn--ghost" onClick={() => download(fm.id + '.md', r.raw_markdown)}>Descargar .md</button>
      {confirm
        ? <span className="hgdw-confirm"><button type="button" className="hgd-btn hgd-btn--danger" autoFocus disabled={Boolean(busy)} onClick={() => act('del:' + fm.id, { action: 'delete', id: fm.id }, () => { onToast?.(`Borrado: «${fm.title}».`); onDeleted(); })}>{busy === 'del:' + fm.id ? 'Borrando…' : 'Sí, borrar'}</button><button type="button" className="hgd-btn hgd-btn--ghost" onClick={() => setConfirm(false)}>No</button></span>
        : <button type="button" className="hgd-btn hgd-btn--ghost hgdw-danger-text" onClick={() => setConfirm(true)}>Borrar</button>}
    </div>
    {sealed && open === null
      ? <form className="hgdw-lockbox" onSubmit={unseal}>
        <span className="hgdw-lockbox-icon" aria-hidden="true"><Lock size={22} /></span>
        <b>Contenido sellado de punta a punta</b>
        <p>Se abre aquí, en tu navegador, con la frase que usaste al sellarlo. Hashcod solo tiene el sobre cifrado.</p>
        {sealErr && <p className="hgd-note" role="alert">{sealErr}</p>}
        <div className="hgd-new"><input className="hgd-input" type="password" autoComplete="current-password" value={pass} onChange={e => setPass(e.target.value)} placeholder="Frase del sello" aria-label="Frase del sello" />
          <button type="submit" className="hgd-btn hgd-btn--primary" data-gitdock="unseal" disabled={!pass}>Abrir</button></div>
      </form>
      : <>
        <div className="hgdw-viewtabs" role="tablist" aria-label="Cómo ver el contenido">
          {[['read', 'Vista'], ['raw', 'Markdown']].map(([v, l]) => <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)}>{l}</button>)}
        </div>
        {view === 'read' && html ? <div className="hgdw-md hce-md" data-gitdock="rendered" dangerouslySetInnerHTML={{ __html: html }} />
          : <pre className="hgdw-raw" data-gitdock="raw">{view === 'raw' && open === null ? r.raw_markdown : shown}</pre>}
      </>}
    <details className="hgdw-meta-box"><summary>Datos del recurso</summary><dl>{meta.map(([k, v]) => <React.Fragment key={k}><dt>{k}</dt><dd>{v}</dd></React.Fragment>)}</dl></details>
  </article>;
}

// ---- bóveda: lista con el modo de memoria, filtros y lo que el modo deja fuera (con la razón)
function Vault({ data, selected, setSelected, renderMarkdown, onEdit, onNew, onOpen, onToast, act, busy, version }) {
  const [mode, setMode] = React.useState('');
  const [asOf, setAsOf] = React.useState('');
  const [cat, setCat] = React.useState('');
  const [text, setText] = React.useState('');
  const [recall, setRecall] = React.useState<any>({ status: 'idle' });
  const [showOut, setShowOut] = React.useState(false);
  React.useEffect(() => {
    if (!mode) { setRecall({ status: 'idle' }); return undefined; }
    let live = true; setRecall(x => ({ ...x, status: 'loading' }));
    const iso = mode === 'historical' && asOf ? new Date(asOf + 'T23:59:59Z').toISOString().replace(/\.\d+Z$/, 'Z') : '';
    call({ action: 'recall', mode, as_of: iso, filters: cat ? { category: cat } : {} }).then(d => live && setRecall({ status: 'ready', data: d.recall }), e => live && setRecall({ status: 'error', error: e.message }));
    return () => { live = false; };
  }, [mode, asOf, cat, version]);
  const all = data.resources;
  if (all.length === 0) return <div className="hgdw-pane"><div className="hgdw-hero">
    <span className="hgdw-hero-icon" aria-hidden="true"><MarkdownGitDockIcon size={30} /></span>
    <b>Tu bóveda está vacía</b>
    <p>Guarda aquí guías, skills y notas para tus agentes. Empieza con la biblioteca inicial de gitdock (17 recursos de ingeniería, skills y memoria larga) o crea el primero.</p>
    <div className="hgdw-actions"><button type="button" className="hgd-btn hgd-btn--primary" data-gitdock="seed" disabled={Boolean(busy)} aria-busy={busy === 'seed'}
      onClick={() => act('seed', { action: 'import-seed' }, d => onToast?.(d.imported.length ? `Biblioteca inicial: ${d.imported.length} recursos añadidos.` : 'Ya tenías toda la biblioteca inicial.'))}>{busy === 'seed' ? 'Cargando…' : 'Cargar la biblioteca inicial'}</button>
      <button type="button" className="hgd-btn" onClick={onNew}>Crear un recurso</button></div>
  </div></div>;
  const base = mode ? recall.data?.items || [] : all.filter(r => !cat || r.category === cat);
  const q = text.trim().toLowerCase();
  const list = q ? base.filter(r => (r.title + ' ' + r.id + ' ' + r.tags.join(' ')).toLowerCase().includes(q)) : base;
  const out = mode ? recall.data?.rejected || [] : [];
  const cats = CATEGORIES.filter(([v]) => all.some(r => r.category === v));
  return <div className={`hgdw-vault${selected ? ' has-reader' : ''}`}>
    <div className="hgdw-list-col">
      <div className="hgdw-toolbar">
        <input className="hgdw-input" type="search" value={text} onChange={e => setText(e.target.value)} placeholder="Filtrar por título, id o etiqueta" aria-label="Filtrar la bóveda" />
        <select className="hgdw-input" value={mode} onChange={e => setMode(e.target.value)} aria-label="Modo de memoria" data-gitdock="mode">
          <option value="">Todo</option>{MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        {mode === 'historical' && <input className="hgdw-input" type="date" value={asOf} onChange={e => setAsOf(e.target.value)} aria-label="Fecha para el modo histórico" />}
      </div>
      {mode && <p className="hgdw-modehelp">{MODES.find(m => m[0] === mode)[2]}</p>}
      {cats.length > 1 && <div className="hgdw-facets" aria-label="Categorías">
        <button type="button" className={`hgdw-facet${!cat ? ' is-on' : ''}`} aria-pressed={!cat} onClick={() => setCat('')}>Todas <b>{all.length}</b></button>
        {cats.map(([v, l]) => <button key={v} type="button" className={`hgdw-facet${cat === v ? ' is-on' : ''}`} aria-pressed={cat === v} onClick={() => setCat(cat === v ? '' : v)}>{l} <b>{all.filter(r => r.category === v).length}</b></button>)}
      </div>}
      {recall.status === 'error' && <p className="hgd-note" role="alert">{recall.error}</p>}
      {mode && recall.status === 'loading' && !recall.data ? <div className="hgdw-state"><span className="hgd-skel" style={{ width: '90%' }} /><span className="hgd-skel" style={{ width: '70%' }} /></div>
        : <>
          <p className="hgdw-count" role="status">{num(list.length)} {list.length === 1 ? 'recurso' : 'recursos'}{mode ? ` en modo ${modeLabel(mode).toLowerCase()}` : ''}{out.length ? ` · ${out.length} fuera` : ''}</p>
          {list.length === 0 && <p className="hgd-empty-line">Nada coincide con estos filtros.</p>}
          <ul className="hgdw-rows" data-gitdock="vault">
            {list.map(r => <li key={r.id}><button type="button" className={`hgdw-row${selected === r.id ? ' is-on' : ''}`} aria-current={selected === r.id || undefined} onClick={() => setSelected(r.id)} data-id={r.id}>
              <span className="hgdw-row-top"><b>{r.title}</b>{r.sealed && <Lock size={11} />}</span>
              <span className="hgdw-row-ex">{r.sealed ? 'Contenido sellado' : r.excerpt}</span>
              <span className="hgdw-meta">{catLabel(r.category)} · {r.language} · {ago(r.updated_at)}{mode && <> · <GateChip gate={r.gate_decision} /></>}</span>
            </button></li>)}
          </ul>
          {out.length > 0 && <div className="hgdw-out">
            <button type="button" className="hgd-btn hgd-btn--ghost" aria-expanded={showOut} onClick={() => setShowOut(v => !v)}>{showOut ? 'Ocultar' : 'Ver'} lo que este modo deja fuera ({out.length})</button>
            {showOut && <ul className="hgdw-rows" data-gitdock="rejected">{out.map(r => <li key={r.id}><button type="button" className="hgdw-row is-out" onClick={() => setSelected(r.id)}>
              <span className="hgdw-row-top"><b>{r.title}</b><GateChip gate={r.gate_decision} /></span>
              <span className="hgdw-row-ex">{r.gate_decision.reasons.map(reasonText).join(' · ')}</span>
            </button></li>)}</ul>}
          </div>}
        </>}
    </div>
    <div className="hgdw-reader-col">
      {selected ? <Reader id={selected} mode={mode} asOf={mode === 'historical' && asOf ? asOf + 'T23:59:59Z' : ''} renderMarkdown={renderMarkdown} onBack={() => setSelected('')} onEdit={onEdit} onOpen={onOpen} onToast={onToast}
        onDeleted={() => setSelected('')} version={version} act={act} busy={busy} />
        : <div className="hgdw-reader-empty"><MarkdownGitDockIcon size={26} /><p>Elige un recurso para leerlo.</p></div>}
    </div>
  </div>;
}

// ---- bandeja: lo que se guardó sin red
function Outbox({ items, onFlush, onForce, onDiscard, online, busy }) {
  if (!items.length) return null;
  const conflicts = items.filter(e => e.conflict);
  return <div className={`hgdw-outbox${conflicts.length ? ' is-conflict' : ''}`} role="region" aria-label="Cambios sin subir" data-gitdock="outbox">
    <div className="hgdw-outbox-head">
      <b>{items.length === 1 ? '1 cambio sin subir' : `${items.length} cambios sin subir`}</b>
      <small>{online ? (conflicts.length ? 'Alguno choca con un cambio hecho en otro lado: decide qué hacer.' : 'Se suben solos en unos segundos.') : 'Sin conexión: se suben solos cuando vuelva la red.'}</small>
      <button type="button" className="hgd-btn" disabled={busy || !online} onClick={onFlush}>{busy ? 'Subiendo…' : 'Subir ahora'}</button>
    </div>
    <ul>{items.map(e => <li key={e.key}>
      <span><b>{e.label}</b><small>{e.conflict ? e.conflict : `guardado ${ago(e.at)}`}</small></span>
      {e.conflict && <span className="hgdw-outbox-actions"><button type="button" className="hgd-btn" disabled={busy || !online} onClick={() => onForce(e.key)}>Subir mi versión</button>
        <button type="button" className="hgd-btn hgd-btn--ghost" onClick={() => onDiscard(e.key)}>Descartar</button></span>}
    </li>)}</ul>
  </div>;
}

export default function GitDockWindow({ dark, getCurrent, onOpen: openFile, onToast, renderMarkdown, onClose }) {
  const [tab, setTab] = React.useState('vault');
  const [state, setState] = React.useState<any>({ status: 'loading' });
  const [busy, setBusy] = React.useState('');
  const [note, setNote] = React.useState('');
  const [selected, setSelected] = React.useState('');
  const [draft, setDraft] = React.useState(null);
  const [stale, setStale] = React.useState(null);          // body del guardado que chocó (409)
  const [version, setVersion] = React.useState(0);
  const [outbox, setOutbox] = React.useState([]);
  const [flushing, setFlushing] = React.useState(false);
  const online = useOnline();
  const live = React.useRef(true), dialog = React.useRef(null), sig = React.useRef('');
  React.useEffect(() => () => { live.current = false; }, []);
  const tag = state.data?.owner_tag;
  // abrir algo en el editor cierra la ventana: así se ve el archivo recién abierto
  const onOpen = React.useCallback((name, body) => { const ok = openFile?.(name, body); if (ok) onClose(); return ok; }, [openFile, onClose]);

  const apply = React.useCallback(d => {
    // la vista cambió de verdad (otro equipo subió algo, o lo hicimos aquí): las pestañas vuelven a pedir lo suyo
    const s = d.resources.map(r => r.id + r.sha256).join('|') + d.tokens.length;
    setState({ status: 'ready', data: d });
    if (s !== sig.current) { sig.current = s; setVersion(v => v + 1); }
  }, []);
  const syncOutbox = React.useCallback(() => { if (tag) setOutbox(outboxList(tag)); }, [tag]);
  const flush = React.useCallback(async (force = '') => {
    if (!tag || !outboxList(tag).length) return;
    setFlushing(true);
    try {
      const r = await outboxFlush(tag, { force });
      if (r.last && live.current) apply(r.last);
      if (r.sent) onToast?.(r.sent === 1 ? 'Se subió 1 cambio que estaba esperando.' : `Se subieron ${r.sent} cambios que estaban esperando.`);
    } finally { if (live.current) { setFlushing(false); syncOutbox(); } }
  }, [tag, apply, onToast, syncOutbox]);

  const load = React.useCallback(async quiet => {
    try { const d = await call(); if (live.current) apply(d); }
    catch (e) { if (live.current && !quiet) setState(x => (x.data ? x : { status: 'error', error: e.message, code: e.code })); }
  }, [apply]);
  React.useEffect(() => {
    load(false);
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(true); }, 10000);
    return () => clearInterval(t);
  }, [load]);
  React.useEffect(() => { syncOutbox(); }, [syncOutbox]);
  React.useEffect(() => { if (online && outbox.some(e => !e.conflict)) flush(); }, [online, version]); // eslint-disable-line react-hooks/exhaustive-deps

  // foco: entra a la ventana, Tab no se escapa, Esc cierra; al cerrar, el botón de la barra recupera el foco (lo hace quien abre)
  React.useEffect(() => { dialog.current?.querySelector('[role="tab"][aria-selected="true"]')?.focus(); }, [state.status === 'ready']); // eslint-disable-line react-hooks/exhaustive-deps
  const keys = e => {
    if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); onClose(); return; }
    if (e.key !== 'Tab') return;
    const f = [...dialog.current.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]')].filter(x => x.offsetParent !== null);
    const i = f.indexOf(document.activeElement);
    if (f.length && (e.shiftKey ? i <= 0 : i === f.length - 1)) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); }
  };

  const act = async (key, body, after) => {
    setBusy(key); setNote('');
    try { const d = await call(body); if (!live.current) return; apply(d); after?.(d); }
    catch (e) { if (live.current) setNote(e.message); }
    finally {
      if (live.current) setBusy('');
      // si el botón pulsado desapareció (revocar, borrar), el foco vuelve a la ventana: así Esc y Tab siguen funcionando
      requestAnimationFrame(() => { const el = dialog.current; if (el && !el.contains(document.activeElement)) el.querySelector('[role="tab"][aria-selected="true"]')?.focus(); });
    }
  };
  const save = async body => {
    setBusy('save'); setNote(''); setStale(null);
    try {
      const d = await call({ action: 'save', ...body });
      if (!live.current) return;
      apply(d); onToast?.(`Guardado: «${d.saved.title || body.resource.title}».`);
      setDraft(null); setSelected(body.resource.id); setTab('vault');
    } catch (e) {
      if (!live.current) return;
      if (e.network) {
        try { outboxAdd(tag, { action: 'save', ...body }, body.resource.title); syncOutbox(); onToast?.('Sin conexión: el cambio espera en este navegador y se sube solo.'); setDraft(null); setTab('vault'); }
        catch (err) { setNote(err.message); }
      } else if (e.status === 409 && e.code === 'stale') { setStale({ action: 'save', ...body }); }
      else setNote(e.message);
    } finally { if (live.current) setBusy(''); }
  };
  const push = () => {
    const c = getCurrent?.(); if (!c) return;
    act('push', { action: 'push', name: c.name, title: gitdockTitle(c.name, c.doc), body: c.doc }, r => { onToast?.(`Subido a Dock como «${r.pushed.id}».`); setSelected(r.pushed.id); setDraft(null); setTab('vault'); });
  };
  const go = t => { setTab(t); setNote(''); if (t === 'new') setDraft(d => (d && !d.edit ? d : emptyDraft(getCurrent ? { ...getCurrent() } : null))); };
  const edit = d => { setDraft(d); setTab('new'); setNote(''); };

  const d = state.data;
  const pending = outbox.length;
  const status = !online ? ['off', 'Sin conexión'] : pending ? ['wait', `${pending} sin subir`] : ['on', 'Sincronizado'];
  const current = getCurrent?.();
  const body = state.status === 'loading' ? <div className="hgdw-pane" aria-busy="true"><span className="hgd-sr" role="status">Cargando…</span>{[88, 64, 76].map(w => <span key={w} className="hgd-skel" style={{ width: `${w}%` }} aria-hidden="true" />)}</div>
    : state.status === 'error' ? <div className="hgdw-pane"><div className="hgdw-hero" role="alert"><b>{state.code === 'login' ? 'Necesitas tu cuenta' : 'No se pudo abrir'}</b><p>{state.error}</p>
      {state.code !== 'login' && <button type="button" className="hgd-btn" onClick={() => { setState({ status: 'loading' }); load(false); }}>Reintentar</button>}</div></div>
      : tab === 'vault' ? <Vault data={d} selected={selected} setSelected={setSelected} renderMarkdown={renderMarkdown} onEdit={edit} onNew={() => go('new')} onOpen={onOpen} onToast={onToast} act={act} busy={busy} version={version} />
        : tab === 'search' ? <SearchTab version={version} onPick={id => { setSelected(id); setTab('vault'); }} />
          : tab === 'new' ? <div className="hgdw-pane">{draft && <GitDockForm initial={draft} ids={d.resources.map(r => r.id)} busy={busy === 'save'} current={current ? { ...current, title: current.name.replace(/\.(md|markdown)$/i, '') } : null}
            onSave={save} onCancel={() => { setDraft(null); setTab('vault'); }} />}</div>
            : tab === 'skills' ? <SkillsTab version={version} onOpen={onOpen} onToast={onToast} />
              : tab === 'context' ? <ContextTab version={version} onOpen={onOpen} onToast={onToast} />
                : tab === 'activity' ? <ActivityTab version={version} stats={d.stats} />
                  : <div className="hgdw-pane hgdw-connect"><div className="hgdw-pane-head"><div><h3>Conectar la app de escritorio</h3><p>Todo funciona aquí sin instalar nada. Si además usas gitdock.exe, conéctalo con un token y se sincroniza solo con lo de esta ventana.</p></div></div>
                    <Connect d={d} busy={busy} act={act} onToast={onToast} headingId="hgdw-connect-h" title="Tokens y comandos" /></div>;

  return createPortal(<div className="hce-modal-backdrop hgdw-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div ref={dialog} className={`hgdw${dark ? ' is-dark' : ''}`} role="dialog" aria-modal="true" aria-label="Dock" onKeyDown={keys} data-gitdock="window">
      <header className="hgdw-head">
        {/* El título es solo el icono (pedido del dueño): sin nombre a la vista; el nombre accesible está en aria-label del diálogo. */}
        <span className="hgd-logo hgdw-logo" aria-hidden="true"><MarkdownGitDockIcon size={20} /></span>
        {d && <span className="hgdw-head-stats">{num(d.stats.total)} {d.stats.total === 1 ? 'recurso' : 'recursos'} · {kb(d.stats.bytes)}</span>}
        <span className={`hgdw-status is-${status[0]}`} role="status" data-gitdock="status">{status[1]}</span>
        {current && state.status === 'ready' && <button type="button" className="hgd-btn hgd-btn--primary hgdw-push" data-gitdock="push" aria-label="Subir este archivo" title={`Subir «${current.name}» tal como está en el editor`} disabled={Boolean(busy)} aria-busy={busy === 'push'} onClick={push}>
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 16V4M7 9l5-5 5 5M5 20h14" /></svg>
          <span>{busy === 'push' ? 'Subiendo…' : 'Subir este archivo'}</span></button>}
        <button type="button" className="hgd-btn hgd-btn--ghost hgd-btn--icon hgdw-close" aria-label="Cerrar" onClick={onClose}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg></button>
      </header>
      <nav className="hgdw-nav" role="tablist" aria-orientation="vertical" aria-label="Secciones"
        onKeyDown={e => { const i = TABS.findIndex(t => t[0] === tab); const n = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]; if (!n) return; e.preventDefault(); const t = TABS[(i + n + TABS.length) % TABS.length][0]; go(t); requestAnimationFrame(() => dialog.current?.querySelector(`[data-tab="${t}"]`)?.focus()); }}>
        {TABS.map(([k, l, icon]) => <button key={k} type="button" role="tab" data-tab={k} aria-selected={tab === k} tabIndex={tab === k ? 0 : -1} disabled={state.status !== 'ready'} onClick={() => go(k)}>
          {icon}<span>{k === 'new' && draft?.edit ? 'Editar' : l}</span>{k === 'skills' && d?.stats.categories['agent-skill'] ? <em>{d.stats.categories['agent-skill']}</em> : null}</button>)}
      </nav>
      <main className="hgdw-main" role="tabpanel" aria-label={TABS.find(t => t[0] === tab)[1]}>
        {tag && <Outbox items={outbox} online={online} busy={flushing} onFlush={() => flush()} onForce={k => flush(k)} onDiscard={k => { outboxRemove(k); syncOutbox(); }} />}
        {note && <p className="hgd-note" role="alert">{note}</p>}
        {stale && <div className="hgdw-stale" role="alert">
          <p><b>Alguien cambió este recurso mientras lo editabas</b> (otro equipo o la app de escritorio). No se guardó nada para no pisar ese cambio.</p>
          <div className="hgdw-actions"><button type="button" className="hgd-btn hgd-btn--primary" onClick={() => { const { base_sha256: _b, ...rest } = stale; save({ resource: rest.resource, create: false }); }}>Guardar mi versión igual</button>
            <button type="button" className="hgd-btn" onClick={() => { setStale(null); setSelected(stale.resource.id); setDraft(null); setTab('vault'); }}>Ver la versión actual</button></div>
        </div>}
        {body}
      </main>
    </div>
  </div>, document.body);
}
