import React from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import { Tick02Icon, Cancel01Icon, Delete02Icon, PlusSignIcon } from '@hugeicons/core-free-icons';
import Popover from './Popover';
import { DIAGRAM_SHAPES } from './hfm-diagram.mjs';

const labels={step:'Rectángulo',start:'Inicio',end:'Resultado',decision:'Decisión',circle:'Elipse',database:'Base de datos',document:'Documento',note:'Nota'};
const colors=['#ffffff','#18181b','#71717a','#ef4444','#f59e0b','#22c55e','#06b6d4','#2563eb','#9333ea','#ec4899'];
const titles={add:'Agregar figura',edit:'Nombre y propiedades',color:'Color de figura',connect:'Conectar figuras',layout:'Organizar diagrama',duplicate:'Duplicar figura',delete:'Eliminar elementos'};
export default function DiagramEditorPanel({anchor,dark,graph,action,shape,nodeId,onClose,onSave}){
 const [id,setId]=React.useState(graph.nodes.some(n=>n.id===nodeId)?nodeId:graph.nodes[0].id);
 const node=graph.nodes.find(n=>n.id===id)||graph.nodes[0];
 const [label,setLabel]=React.useState(action==='add'?'Nueva figura':node.label);
 const [detail,setDetail]=React.useState(node.detail||'');
 const [title,setTitle]=React.useState(graph.title);
 const [kind,setKind]=React.useState(shape||node.shape);
 const [color,setColor]=React.useState(node.color||'#2563eb');
 const [to,setTo]=React.useState(graph.nodes.find(n=>n.id!==id)?.id||id);
 const [relation,setRelation]=React.useState('');
 const [layout,setLayout]=React.useState(graph.layout==='horizontal'?'horizontal':'vertical');
 const [mode,setMode]=React.useState('node'),[edge,setEdge]=React.useState('0');
 const [error,setError]=React.useState('');
 const pick=value=>{const n=graph.nodes.find(n=>n.id===value);if(!n)return;setId(value);setLabel(n.label);setDetail(n.detail||'');setKind(n.shape);setColor(n.color||'#2563eb');};
 const save=op=>{try{if(onSave(op)===false)setError('No se pudo aplicar el cambio. Reabre el preview.');}catch(e){setError(e.message||'No se pudo aplicar el cambio.');}};
 const selector=<label>Figura<select value={id} onChange={e=>pick(e.target.value)}>{graph.nodes.map(n=><option key={n.id} value={n.id}>{n.label}</option>)}</select></label>;
 const shapes=<label>Forma<select value={kind} onChange={e=>setKind(e.target.value)}>{DIAGRAM_SHAPES.map(s=><option key={s} value={s}>{labels[s]}</option>)}</select></label>;
 const submit=()=>{
  if(action==='add')save({action,shape:kind,label});
  else if(action==='edit')save({action,id,label,shape:kind,detail});
  else if(action==='color')save({action,id,color});
  else if(action==='connect')save({action,from:id,to,label:relation});
  else if(action==='layout')save({action,layout});
  else if(action==='delete')save(mode==='edge'?{action:'unlink',index:Number(edge)}:{action,id});
  else save({action,id});
 };
 return <Popover anchor={anchor} dark={dark} width={310} role="dialog" label={titles[action]} onClose={onClose} focusFirst="input,select,button" keepTab className="hfm-diagram-pop">
  <form className="hfm-diagram-form" onSubmit={e=>{e.preventDefault();submit();}}>
   <div className="hfm-diagram-pop-head"><strong>{titles[action]}</strong><button type="button" aria-label="Cerrar" onClick={()=>onClose(true)}><HugeiconsIcon icon={Cancel01Icon} size={16}/></button></div>
   {action==='edit'&&<><label>Título del diagrama<input value={title} maxLength={100} onChange={e=>setTitle(e.target.value)}/></label><button type="button" className="hfm-diagram-secondary" onClick={()=>save({action:'title',title})}>Cambiar título</button></>}
   {['edit','color','connect','duplicate'].includes(action)&&selector}
   {['add','edit'].includes(action)&&<><label>Nombre<input value={label} maxLength={100} required onChange={e=>setLabel(e.target.value)}/></label>{shapes}</>}
   {action==='edit'&&<label>Descripción<input value={detail} maxLength={80} onChange={e=>setDetail(e.target.value)}/></label>}
   {action==='color'&&<><div className="hfm-diagram-swatches">{colors.map(c=><button type="button" key={c} style={{background:c}} aria-label={'Color '+c} aria-pressed={color===c} onClick={()=>setColor(c)} />)}</div><label>Color personalizado<input type="color" value={color} onChange={e=>setColor(e.target.value)}/></label><button type="button" className="hfm-diagram-secondary" onClick={()=>save({action:'color',id,color:''})}>Restaurar color del tema</button></>}
   {action==='connect'&&<><label>Destino<select value={to} onChange={e=>setTo(e.target.value)}>{graph.nodes.map(n=><option key={n.id} value={n.id}>{n.label}</option>)}</select></label><label>Etiqueta de conexión<input value={relation} maxLength={64} onChange={e=>setRelation(e.target.value)}/></label></>}
   {action==='layout'&&<><label>Distribución<select value={layout} onChange={e=>setLayout(e.target.value)}><option value="vertical">Vertical automática</option><option value="horizontal">Horizontal automática</option></select></label><small>También puedes arrastrar cualquier figura sobre el diagrama. Aplicar una distribución restablece sus posiciones.</small></>}
   {action==='delete'&&<><label>Eliminar<select value={mode} onChange={e=>setMode(e.target.value)}><option value="node">Figura</option><option value="edge" disabled={!graph.links.length}>Conexión</option></select></label>{mode==='node'?selector:<label>Conexión<select value={edge} onChange={e=>setEdge(e.target.value)}>{graph.links.map((l,i)=><option key={i} value={i}>{graph.nodes.find(n=>n.id===l.source)?.label} → {graph.nodes.find(n=>n.id===l.target)?.label}</option>)}</select></label>}<small>{mode==='node'?'Se eliminarán también las conexiones de esta figura.':'Solo se eliminará la conexión seleccionada.'}</small></>}
   {error&&<small role="alert" className="hfm-diagram-error">{error}</small>}
   <button type="submit" className="hfm-diagram-submit"><HugeiconsIcon icon={action==='delete'?Delete02Icon:action==='add'?PlusSignIcon:Tick02Icon} size={16}/>{action==='delete'?'Eliminar':action==='add'?'Agregar':'Aplicar'}</button>
  </form>
 </Popover>;
}
