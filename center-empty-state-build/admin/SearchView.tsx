import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';

// Negocio > Buscar solicitudes: one question over every kind of request (Solicitudes de IA, constancias, denuncias, documentos).
// The server (admin-search-lib.php, POST /api/admin/search behind adminRequire()) fuses words (BM25) and meaning (local embeddings),
// walks the graph of related requests ordered by f = g + h, and lets a local cross-encoder read the best ones. Nothing is written by
// a model: every result is the request's own passage. Passages come from users and outside agents, so they are rendered as plain
// text with <mark> ranges — never as HTML.
// Layout studied from Watermelon UI's command/search blocks (input with leading icon and trailing hint, filter chips, result rows
// with meta + reason chips) and rebuilt on the admin's own tokens.

const KINDS = [['ai', 'Solicitudes de IA'], ['constancia', 'Constancias'], ['report', 'Denuncias'], ['file', 'Documentos']];
const STATUS = { pending: 'Pendiente', approved: 'Aprobada', rejected: 'Rechazada', issued: 'Emitida', open: 'Abierta', actioned: 'Con suspensión', dismissed: 'Descartada', uploaded: 'Subido' };
const STAGES = [['lexical', 'Palabras', 'BM25: coincidencia exacta de palabras, correos, números y nombres de archivo'], ['dense', 'Significado', 'Embeddings locales: encuentra lo mismo dicho con otras palabras'],
  ['graph', 'Relaciones', 'Grafo de solicitudes de la misma cuenta, archivo, servidor o contacto, recorrido por f = g + h'], ['rerank', 'Lectura completa', 'Un modelo local lee la pregunta junto a cada candidata y decide el orden final']];
const VIEW_LABEL = { 'solicitudes-ia': 'Solicitudes de IA', constancias: 'Constancias (PSOT)', denuncias: 'Denuncias', 'revisar-solicitudes': 'Revisar solicitudes' };
const EXAMPLES = ['página que finge ser un banco', 'constancias rechazadas', 'pagos sin confirmar', 'todo lo de una cuenta: correo@ejemplo.com'];
const when = ts => (ts ? new Date(ts * 1000).toLocaleDateString('es', { dateStyle: 'medium' }) : '');
const SearchIcon = () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>;
const WHY_ICON = {
  related: <path d="M4 12h16M12 4v16" />,
  words: <path d="M4 7h16M4 12h10M4 17h13" />, semantic: <><circle cx="12" cy="12" r="3" /><path d="M12 3v3m0 12v3M3 12h3m12 0h3" /></>,
  graph: <><circle cx="6" cy="6" r="2.4" /><circle cx="18" cy="18" r="2.4" /><path d="M8 8l8 8" /></>, rerank: <path d="M5 12l4 4 10-10" />,
};

/** The passage as plain text, with the matched character ranges ([start, length], in code points) wrapped in <mark>. */
function Passage({ passage }) {
  const parts = useMemo(() => {
    const chars = Array.from(passage.text || '');
    const out = []; let at = 0;
    for (const [start, length] of [...(passage.marks || [])].sort((a, b) => a[0] - b[0])) {
      if (start < at || start + length > chars.length) continue;
      if (start > at) out.push([false, chars.slice(at, start).join('')]);
      out.push([true, chars.slice(start, start + length).join('')]);
      at = start + length;
    }
    if (at < chars.length) out.push([false, chars.slice(at).join('')]);
    return out;
  }, [passage]);
  if (!passage.text) return null;
  return <p className="hadm-find-passage"><span className="hadm-find-field">{passage.label}</span>{parts.map(([hit, text], i) => (hit ? <mark key={i}>{text}</mark> : <React.Fragment key={i}>{text}</React.Fragment>))}</p>;
}

const SparkIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z" /></svg>;

/** The model's answer as plain text; each [n] the server confirmed becomes a button that goes to that result. Never HTML. */
function AnswerText({ text, citations, results }) {
  const parts = String(text || '').split(/(\[\d{1,2}\])/);
  const go = id => { const at = results.findIndex(r => r.id === id); const el = document.querySelectorAll('[data-testid="search-result"]')[at]; if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.setAttribute('data-cited', 'true'); setTimeout(() => el.removeAttribute('data-cited'), 1800); } };
  return <p className="hadm-find-answer-text">{parts.map((part, i) => {
    const m = /^\[(\d{1,2})\]$/.exec(part);
    const id = m && citations ? citations[m[1]] : null;
    return id ? <button key={i} type="button" className="hadm-find-cite" aria-label={`Ver la fuente ${m[1]}`} onClick={() => go(id)}>{m[1]}</button> : <React.Fragment key={i}>{part}</React.Fragment>;
  })}</p>;
}

export default function SearchView() {
  const reduce = useReducedMotion();
  const [q, setQ] = useState(''), [kinds, setKinds] = useState([]), [open, setOpen] = useState(false);
  const [state, setState] = useState({ status: 'loading', data: null, error: '' });
  const [retry, setRetry] = useState(0);
  const [answer, setAnswer] = useState({ status: 'idle', data: null, error: '', q: '' });
  const input = useRef(null);
  const asking = useRef(null);
  // a new question (or filter) makes the previous answer stale: it is removed, never shown next to other results
  useEffect(() => { asking.current?.abort(); setAnswer({ status: 'idle', data: null, error: '', q: '' }); }, [q, kinds, open]);
  // The answer is written by a detached process on the server (several seconds): start it, then ask for its state until it ends.
  const ask = async () => {
    asking.current?.abort();
    const controller = new AbortController(); asking.current = controller;
    setAnswer({ status: 'loading', data: null, error: '', q });
    const call = async body => {
      const response = await fetch('/api/admin/search-answer', { method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: controller.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (response.status === 403) { window.location.assign('/'); throw Object.assign(new Error('403'), { name: 'AbortError' }); }
      return response.json().catch(() => ({}));
    };
    try {
      let data = await call({ q, kinds, open });
      if (!data.ok || !data.job) throw new Error(data.error || 'No se pudo generar la respuesta.');
      const job = data.job, started = Date.now();
      do {
        await new Promise((resolve, reject) => { const id = setTimeout(resolve, 1200); controller.signal.addEventListener('abort', () => { clearTimeout(id); reject(Object.assign(new Error('abort'), { name: 'AbortError' })); }, { once: true }); });
        data = await call({ job });
      } while (data.status === 'running' && Date.now() - started < 300000);
      if (data.status === 'running') throw new Error('La respuesta está tardando demasiado. Inténtalo de nuevo.');
      if (!data.ok) throw new Error(data.error || 'No se pudo generar la respuesta.');
      setAnswer({ status: 'ok', data, error: '', q });
    } catch (e) { if (e.name !== 'AbortError') setAnswer({ status: 'error', data: null, error: e.message || 'No se pudo generar la respuesta.', q }); }
  };

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setState(s => ({ ...s, status: 'loading', error: '' }));
      try {
        const response = await fetch('/api/admin/search', { method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: controller.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q, kinds, open }) });
        if (response.status === 403) { window.location.assign('/'); return; }
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo buscar.');
        setState({ status: 'ok', data, error: '' });
      } catch (e) { if (e.name !== 'AbortError') setState(s => ({ ...s, status: 'error', error: e.message || 'No se pudo buscar.' })); }
    }, q ? 320 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [q, kinds, open, retry]);
  // the models load in the background the first time: ask again on its own until they are in
  useEffect(() => {
    if (state.status !== 'ok' || state.data?.models !== 'loading') return undefined;
    const id = setTimeout(() => setRetry(n => n + 1), 5000);
    return () => clearTimeout(id);
  }, [state]);
  useEffect(() => {
    const onKey = e => { if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) { e.preventDefault(); input.current?.focus(); } };
    document.addEventListener('keydown', onKey); return () => document.removeEventListener('keydown', onKey);
  }, []);

  const data = state.data, results = data?.results || [];
  const toggleKind = id => setKinds(list => (list.includes(id) ? list.filter(k => k !== id) : [...list, id]));
  const asked = q.trim() !== '';

  return <div className="hadm-grid">
    <section className="hadm-card hadm-docs hadm-find" aria-labelledby="hadm-find-title">
      <header className="hadm-card-head hadm-docs-head">
        <div className="hadm-docs-titles">
          <span className="hadm-review-mark" aria-hidden="true"><SearchIcon /></span>
          <div><h2 id="hadm-find-title">Buscar solicitudes</h2>
            <p className="hadm-note">{data ? `${data.total} solicitudes de toda la plataforma. La búsqueda corre en este servidor: nada sale de él.` : 'Preparando el índice…'}</p></div>
        </div>
      </header>

      <div className="hadm-find-box" data-busy={state.status === 'loading' && asked}>
        <SearchIcon />
        <input ref={input} type="search" value={q} onChange={e => setQ(e.target.value)} maxLength={300} autoComplete="off" spellCheck="false" enterKeyHint="search"
          aria-label="Buscar en todas las solicitudes" placeholder="Pregunta con tus palabras, o pega un correo, un número o un archivo" />
        {q ? <button type="button" className="hadm-find-clear" aria-label="Borrar la búsqueda" onClick={() => { setQ(''); input.current?.focus(); }}>Borrar</button> : <kbd aria-hidden="true">/</kbd>}
      </div>

      <div className="hadm-docs-filters" role="group" aria-label="Filtrar la búsqueda">
        {KINDS.map(([id, label]) => <button key={id} type="button" className="hadm-docs-filter" aria-pressed={kinds.includes(id)} onClick={() => toggleKind(id)}>{label}</button>)}
        <button type="button" className="hadm-docs-filter hadm-find-open" aria-pressed={open} onClick={() => setOpen(v => !v)}>Solo sin resolver</button>
      </div>

      {data && asked && <ul className="hadm-find-stages" aria-label="Etapas que respondieron esta búsqueda">
        {STAGES.map(([id, label, title]) => <li key={id} data-on={!!data.stages[id]} title={title}><i aria-hidden="true" />{label}<span className="hadm-sr">{data.stages[id] ? ' (activa)' : ' (no disponible)'}</span></li>)}
        {data.stages.graph && data.depth > 0 && <li data-on="true" title="Profundización iterativa: hasta dónde hubo que recorrer las relaciones">{data.depth === 1 ? '1 salto' : `${data.depth} saltos`}</li>}
      </ul>}
      {data && asked && data.related?.length > 0 && <div className="hadm-find-related" data-testid="search-related">
        <span className="hadm-find-field">Palabras relacionadas</span>
        {data.related.map(w => <button key={w.word} type="button" className="hadm-find-word" title="Añadir a la búsqueda" onClick={() => { setQ(v => `${v.trim()} ${w.word}`); input.current?.focus(); }}>{w.word}</button>)}
      </div>}
      {data && asked && results.length > 0 && <div className="hadm-find-answer" data-status={answer.status} data-testid="search-answer">
        {answer.status === 'idle' && <div className="hadm-find-ask">
          <button type="button" className="hadm-btn hsec-primary" disabled={!data.llm} onClick={ask}><SparkIcon />Responder con IA</button>
          <p className="hadm-note">{data.llm ? 'Un modelo de lenguaje dentro de este servidor redacta una respuesta con las solicitudes encontradas y las palabras relacionadas. Nada sale del servidor; tarda unos segundos.'
            : 'Este servidor no tiene instalado el modelo de lenguaje local. La búsqueda y las palabras relacionadas sí funcionan.'}</p>
        </div>}
        {answer.status === 'loading' && <div className="hadm-find-thinking" role="status"><span className="hadm-find-steps"><i data-done="true">Pregunta</i><i data-done="true">Recuperación</i><i data-done="true">Palabras relacionadas</i><i data-done="true">Prompt</i><i>Generación</i></span><span className="hadm-find-lines" aria-hidden="true"><b /><b /><b /></span><span className="hadm-sr">Generando la respuesta…</span></div>}
        {answer.status === 'error' && <p className="hadm-error-text" role="alert">{answer.error} <button type="button" className="hadm-link" onClick={ask}>Reintentar</button></p>}
        {answer.status === 'ok' && <>
          <p className="hadm-find-answer-head"><SparkIcon /><b>Respuesta</b>{answer.data.dropped > 0 && <span className="hadm-tag hadm-find-stale" title="Frases que el modelo escribió y que las solicitudes citadas no respaldan">{answer.data.dropped === 1 ? '1 frase sin respaldo quitada' : `${answer.data.dropped} frases sin respaldo quitadas`}</span>}</p>
          <AnswerText text={answer.data.answer} citations={answer.data.citations} results={results} />
          <p className="hadm-note">{answer.data.found === false ? 'El modelo no encontró la respuesta en las solicitudes recuperadas. Míralas abajo o pregunta de otra forma. ' : ''}Redactada por un modelo de lenguaje {answer.data.local === false ? 'externo' : 'local'}{answer.data.model ? ` (${answer.data.model})` : ''} solo con las solicitudes de abajo; cada frase se comprobó contra la solicitud que cita{answer.data.masked > 0 ? `, y ${answer.data.masked} ${answer.data.masked === 1 ? 'dato personal se ocultó' : 'datos personales se ocultaron'} antes de enviarlas` : ''}. Puede equivocarse: las fuentes mandan.</p>
        </>}
      </div>}
      {data?.models === 'loading' && <p className="hadm-note hadm-find-note" role="status">Los modelos locales se están cargando (unos segundos). Mientras tanto se busca por palabras y relaciones; esta página vuelve a preguntar sola.</p>}
      {data?.models === 'absent' && asked && <p className="hadm-note hadm-find-note">Este servidor no tiene los modelos locales instalados: se busca por palabras y relaciones.</p>}
      {data?.problems?.length > 0 && <p className="hadm-note hadm-find-note" role="status">No se pudo leer: {data.problems.join(', ')}. El resto sí está incluido.</p>}
      {state.status === 'error' && <p className="hadm-error-text" role="alert">{state.error} <button type="button" className="hadm-link" onClick={() => setRetry(n => n + 1)}>Reintentar</button></p>}

      {state.status === 'loading' && !data && <ul className="hadm-docs-list" aria-hidden="true">{[0, 1, 2].map(i => <li key={i} className="hadm-doc hadm-doc--skeleton"><span /><span /></li>)}</ul>}
      {data && results.length === 0 && state.status !== 'error' && <div className="hadm-docs-empty">
        <p className="hadm-docs-empty-title">{asked ? 'Ninguna solicitud responde a eso' : data.total === 0 ? 'Todavía no hay solicitudes' : 'Nada con estos filtros'}</p>
        <p className="hadm-note">{asked ? 'Prueba con otras palabras o quita un filtro.' : 'Cuando lleguen solicitudes de IA, constancias, denuncias o documentos, aparecerán aquí.'}</p>
        {asked && <div className="hadm-find-examples">{EXAMPLES.slice(0, 3).map(text => <button key={text} type="button" className="hadm-docs-filter" onClick={() => setQ(text)}>{text}</button>)}</div>}
      </div>}

      {results.length > 0 && <>
        {!asked && <p className="hadm-find-caption">Las más recientes, primero las que esperan respuesta</p>}
        <ol className="hadm-docs-list hadm-find-list" aria-label="Resultados" aria-busy={state.status === 'loading'}>
          {results.map((r, i) => <motion.li key={r.id} className="hadm-doc hadm-find-item" data-kind={r.kind} data-testid="search-result"
            initial={reduce ? false : { opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: reduce ? 0 : Math.min(i, 10) * .025, duration: .18 }}>
            <span className="hadm-doc-mark hadm-find-rank" aria-hidden="true">{asked ? i + 1 : '·'}</span>
            <span className="hadm-acct-main">
              <span className="hadm-acct-email">{r.title} <span className={`hadm-tag${r.stepsToResolve > 0 ? ' hadm-tag--dark' : ''}`}>{STATUS[r.status] || r.status}</span>{r.stale && <span className="hadm-tag hadm-find-stale" title="Sin resolver desde hace una semana o más">Lleva {r.ageDays} días</span>}</span>
              <span className="hadm-acct-meta"><span>{r.kindLabel}</span>{r.createdAt > 0 && <span>{when(r.createdAt)}</span>}{r.stepsToResolve > 0 && <span>{r.stepsToResolve === 1 ? 'a 1 paso de resolverse' : `a ${r.stepsToResolve} pasos de resolverse`}</span>}{r.hops > 0 && <span>relacionada</span>}</span>
              <Passage passage={r.passage} />
              {r.why.length > 0 && <span className="hadm-find-why" aria-label="Por qué aparece">
                {r.why.map((w, k) => <span key={k} className="hadm-find-chip" data-type={w.type}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{WHY_ICON[w.type]}</svg>{w.text}</span>)}
              </span>}
            </span>
            <a className="hadm-btn hadm-find-go" href={`#${r.view}`}>Abrir en {VIEW_LABEL[r.view] || 'su lista'}</a>
          </motion.li>)}
        </ol>
      </>}
    </section>
  </div>;
}
