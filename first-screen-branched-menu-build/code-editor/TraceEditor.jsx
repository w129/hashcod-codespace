import React from 'react';
import { TRACE_LIMIT, TRACE_CODE_LIMIT, TRACE_LANGS, TRACE_STATUS, newTraceBlock, traceMarkdown, traceLineType } from './trace-model.mjs';
import './trace-editor.css';

// Original implementation of the Trace/TraceCollapsible anatomy supplied by the owner.
// Text is rendered as React text, never injected as HTML or executed.
export function TraceGlyph({ name = 'edit', size = 15 }) {
  const paths = {
    edit: <><path d="m16 3 5 5M4 20l4-1L21 6a2.1 2.1 0 0 0-3-3L5 16l-1 4Z"/></>,
    search: <><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></>,
    terminal: <><path d="m4 6 6 6-6 6m9 0h7"/></>,
    plus: <path d="M12 5v14M5 12h14"/>,
    close: <path d="m6 6 12 12M18 6 6 18"/>,
    down: <path d="m6 9 6 6 6-6"/>,
    right: <path d="m9 6 6 6-6 6"/>,
    up: <path d="m6 15 6-6 6 6"/>,
    copy: <><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></>,
    download: <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>,
    expand: <path d="M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6"/>,
    eye: <><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></>,
    trash: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v6m4-6v6"/>,
    check: <path d="m5 12 4 4L19 6"/>,
  };
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[name] || paths.edit}</svg>;
}
const labels = { normal:'Normal', running:'En curso', success:'Correcto', error:'Error', edit:'Edición', search:'Búsqueda', terminal:'Terminal' };
const action = (name, label, onClick, disabled=false) => <button type="button" className="htrace-icon" title={label} aria-label={label} onClick={onClick} disabled={disabled}><TraceGlyph name={name}/></button>;
const uid = () => globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2);
const modes = { text:'txt', typescript:'ts', javascript:'js', python:'py', bash:'sh', json:'json', html:'html', css:'css', sql:'sql', c:'c', cpp:'cpp', java:'java', rust:'rs', go:'go', php:'php', yaml:'yaml', markdown:'md', diff:'txt' };
function TraceCodeInput({ block, change, loadCore }) {
  const host = React.useRef(null), api = React.useRef(null), latest = React.useRef({ block, change });
  latest.current = { block, change };
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => {
    let cancelled = false;
    loadCore().then(core => {
      if (cancelled || !host.current) return;
      const current = latest.current;
      api.current = core.mount(host.current, { doc:current.block.code, lang:modes[current.block.language] || 'txt', wrap:false, highlighted:[],
        onChange: value => {
          const text = value.slice(0,TRACE_CODE_LIMIT);
          latest.current.change({ code:text });
          if (value !== text) queueMicrotask(() => { if (api.current?.getDoc() === value) api.current.setDoc(text, []); });
        } });
      setReady(true);
      api.current.measure();
    }).catch(() => {});
    return () => { cancelled = true; api.current?.destroy(); api.current = null; };
  }, [loadCore]);
  React.useEffect(() => { api.current?.setLang(modes[block.language] || 'txt'); }, [block.language]);
  React.useEffect(() => { if (api.current && api.current.getDoc() !== block.code) api.current.setDoc(block.code, []); }, [block.code]);
  return <div className="htrace-code-input">
    <div ref={host} className="htrace-code-host" hidden={!ready}/>
    {!ready && <textarea aria-label="Código del bloque" spellCheck={false} value={block.code} maxLength={TRACE_CODE_LIMIT} placeholder="// Escribe tu código…" onChange={e => change({code:e.target.value})}/>}
  </div>;
}
function CodePreview({ block, copy }) {
  return <div className="htrace-code">
    <div className="htrace-code-head"><span>{block.diff?'diff':block.language}</span>{action('copy','Copiar código',()=>copy(block.code))}</div>
    <pre aria-label="Vista previa del código">{block.code.split('\n').map((line,i) => <span key={i} className={'htrace-code-line '+traceLineType(line,block.diff,block.status)}>{line || ' '}</span>)}</pre>
  </div>;
}
export default function TraceEditor({ blocks, onChange, onClose, expanded, onExpand, loadCore, onDownload, saved }) {
  const [preview,setPreview] = React.useState(false), [notice,setNotice] = React.useState('');
  const update = (id, data) => onChange(current => current.map(b => b.id === id ? {...b,...data} : b));
  const move = (index, direction) => {
    const next = blocks.slice(), target=index+direction;
    if (target<0 || target>=next.length) return;
    [next[index],next[target]]=[next[target],next[index]]; onChange(() => next);
  };
  const add = () => { if (blocks.length < TRACE_LIMIT) { setPreview(false); onChange(current => current.length < TRACE_LIMIT ? [...current,newTraceBlock(uid())] : current); } };
  const copy = async value => { try { await navigator.clipboard.writeText(value); setNotice('Copiado'); } catch { setNotice('No se pudo copiar; puedes descargar el documento.'); } };
  return <section className="htrace" aria-label="Trace Editor">
    <div className="htrace-header">
      <TraceGlyph/><strong>Trace Editor</strong><span className="htrace-count">{blocks.length} bloques</span>
      <span className="htrace-spacer"/>
      <button type="button" className="htrace-button" aria-pressed={preview} onClick={()=>setPreview(p=>!p)}><TraceGlyph name={preview?'edit':'eye'}/><span>{preview?'Editar':'Vista previa'}</span></button>
      {action('download','Descargar Trace en Markdown',()=>onDownload(traceMarkdown(blocks)),!blocks.length)}
      {action('expand',expanded?'Vista compacta':'Vista amplia',onExpand)}
      {action('close','Cerrar Trace Editor',onClose)}
    </div>
    <div className="htrace-body">
      {!blocks.length && <div className="htrace-empty"><TraceGlyph size={23}/><strong>Documenta tu código</strong><p>Agrega texto, código y resultados en una secuencia de bloques.</p></div>}
      <div className="htrace-timeline">
        {blocks.map((b,i) => <article key={b.id} className={'htrace-item is-'+b.status}>
          <div className="htrace-row">
            <span className="htrace-symbol"><TraceGlyph name={b.kind}/></span>
            <button type="button" className="htrace-trigger" aria-expanded={b.open} onClick={()=>update(b.id,{open:!b.open})}>
              <span className="htrace-title">{b.title || 'Bloque '+(i+1)}</span>
              {b.description && preview && <span className="htrace-description">{b.description}</span>}
              {b.status!=='normal' && <span className="htrace-state">{labels[b.status]}</span>}
              <TraceGlyph name={b.open?'down':'right'} size={13}/>
            </button>
            {!preview && <div className="htrace-order">{action('up','Subir bloque '+(i+1),()=>move(i,-1),i===0)}{action('down','Bajar bloque '+(i+1),()=>move(i,1),i===blocks.length-1)}{action('trash','Eliminar bloque '+(i+1),()=>onChange(current=>current.filter(x=>x.id!==b.id)))}</div>}
          </div>
          {b.open && <div className="htrace-content">
            {preview ? <>{b.description && <p className="htrace-detail">{b.description}</p>}{b.code && <CodePreview block={b} copy={copy}/>}</> : <>
              <label className="htrace-field">Título<input aria-label="Título del bloque" value={b.title} maxLength={240} placeholder="Describe lo que hiciste" onChange={e=>update(b.id,{title:e.target.value})}/></label>
              <label className="htrace-field">Texto<textarea aria-label="Texto del bloque" rows={2} value={b.description} maxLength={4000} placeholder="Explicación, instrucciones o resultados…" onChange={e=>update(b.id,{description:e.target.value})}/></label>
              <div className="htrace-options">
                <label>Tipo<select aria-label="Tipo de bloque" value={b.kind} onChange={e=>update(b.id,{kind:e.target.value})}>{['edit','search','terminal'].map(k=><option key={k} value={k}>{labels[k]}</option>)}</select></label>
                <label>Estado<select aria-label="Estado del bloque" value={b.status} onChange={e=>update(b.id,{status:e.target.value})}>{TRACE_STATUS.map(s=><option key={s} value={s}>{labels[s]}</option>)}</select></label>
                <label>Lenguaje<select aria-label="Lenguaje del bloque" value={b.language} onChange={e=>update(b.id,{language:e.target.value})}>{TRACE_LANGS.map(l=><option key={l}>{l}</option>)}</select></label>
                <label className="htrace-check"><input type="checkbox" checked={b.diff} onChange={e=>update(b.id,{diff:e.target.checked})}/>Diff</label>
              </div>
              <TraceCodeInput block={b} change={data=>update(b.id,data)} loadCore={loadCore}/>
              {b.diff && <small>Prefija las líneas añadidas con + y las eliminadas con − (guion ASCII: -).</small>}
            </>}
          </div>}
        </article>)}
      </div>
      {!preview && <button type="button" className="htrace-add" onClick={add} disabled={blocks.length>=TRACE_LIMIT}><TraceGlyph name="plus"/>Añadir bloque</button>}
    </div>
    <div className="htrace-footer" role="status"><span>{notice || 'Texto y código · No ejecuta comandos'}</span><span>{saved==='saved'?'Guardado':saved==='pending'?'Guardando…':'Sin espacio'}</span></div>
  </section>;
}
