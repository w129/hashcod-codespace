import React from 'react';
import Popover from './Popover';
import { TRACE_ICONS,TRACE_COLORS,TRACE_LANGUAGES,TRACE_STATES } from './trace-markdown.mjs';
import './markdown-trace.css';

export function TraceIcon({name='pencil',size=16}) {
 return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={(TRACE_ICONS[name]||TRACE_ICONS.pencil)[1]}/></svg>;
}
const states={normal:'Normal',running:'En curso',success:'Correcto',error:'Error'};
export default function MarkdownTracePicker({anchor,block,mode,onClose,onSave,dark}) {
 const [draft,setDraft]=React.useState(block),[query,setQuery]=React.useState('');
 const change=(key,value)=>setDraft(d=>({...d,[key]:value}));
 const normalize = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
 const matching=Object.entries(TRACE_ICONS).filter(([k,[label]])=>normalize(k+' '+label).includes(normalize(query.trim())));
 const tab=e=>{if(e.key!=='Tab')return;const all=[...e.currentTarget.querySelectorAll('button:not(:disabled),input,textarea,select')];if(!all.length)return;const at=all.indexOf(document.activeElement);e.preventDefault();all[(at+(e.shiftKey?-1:1)+all.length)%all.length]?.focus();};
 return <Popover anchor={anchor} onClose={onClose} dark={dark} width={mode==='edit'?440:300} role="dialog" label={mode==='edit'?'Editar bloque Trace':'Cambiar icono y color'} className="hmt-picker" focusFirst={mode==='edit'?'input':'input[type=search]'} onKeyDown={tab}>
  <div className="hmt-picker-head"><strong>{mode==='edit'?'Editar bloque Trace':'Icono y color'}</strong><button type="button" aria-label="Cerrar selector" onClick={()=>onClose(true)}>×</button></div>
  {/* aria-label: the field's name is its label only, not the label plus the code already inside it */}
  {mode==='icon'?<>
    <input type="search" className="hmt-search" placeholder="Buscar entre 130 iconos..." aria-label="Buscar icono" value={query} onChange={e=>setQuery(e.target.value)}/>
    <p className="hmt-catalog-count" aria-live="polite">{matching.length} de {Object.keys(TRACE_ICONS).length} iconos</p>
    <div className="hmt-icon-grid">{matching.map(([name,[label]])=><button type="button" key={name} title={label} aria-label={label} aria-pressed={draft.icon===name} className={'hmt-color-'+draft.color} onClick={()=>change('icon',name)}><TraceIcon name={name}/></button>)}</div>
    {!matching.length&&<p className="hmt-empty">No se encontraron iconos.</p>}
    <p className="hmt-picker-label">Color de la línea</p>
    <div className="hmt-colors">{Object.entries(TRACE_COLORS).map(([name,[label]])=><button type="button" key={name} title={label} aria-label={label} aria-pressed={draft.color===name} className={'hmt-swatch hmt-color-'+name} onClick={()=>change('color',name)}>{draft.color===name?'✓':''}</button>)}</div>
  </>:<>
   <label>Título (Markdown)<input aria-label="Título (Markdown)" value={draft.title} maxLength={240} onChange={e=>change('title',e.target.value)}/></label>
   <label>Texto (Markdown)<textarea aria-label="Texto (Markdown)" rows={3} value={draft.description} maxLength={4000} onChange={e=>change('description',e.target.value)}/></label>
   <label>Lenguaje<select aria-label="Lenguaje" value={draft.language} onChange={e=>change('language',e.target.value)}>{TRACE_LANGUAGES.map(l=><option key={l}>{l}</option>)}</select></label>
   <label>Código<textarea aria-label="Código" className="hmt-code-edit" rows={7} spellCheck={false} value={draft.code} maxLength={16000} onChange={e=>change('code',e.target.value)}/></label>
   <label className="hmt-check"><input type="checkbox" checked={draft.diff} onChange={e=>change('diff',e.target.checked)}/>Mostrar diferencias (+ / −)</label>
  </>}
  <label>Estado<select aria-label="Estado" value={draft.status} onChange={e=>change('status',e.target.value)}>{TRACE_STATES.map(s=><option key={s} value={s}>{states[s]}</option>)}</select></label>
  <div className="hmt-picker-actions"><button type="button" className="hce-btn" onClick={()=>onClose(true)}>Cancelar</button><button type="button" className="hce-btn hce-btn--primary" onClick={()=>onSave(mode==='icon'?{icon:draft.icon,color:draft.color,status:draft.status}:{title:draft.title,description:draft.description,language:draft.language,code:draft.code,diff:draft.diff,status:draft.status})}>Aplicar</button></div>
 </Popover>;
}
