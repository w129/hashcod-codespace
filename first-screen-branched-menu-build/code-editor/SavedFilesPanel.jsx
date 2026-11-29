import React from 'react';
import Popover from './Popover';
import {cloudRequest} from './cloud-library';
export function CloudSaveGlyph({kind='save',size=14}){
 const paths={save:'M4 3h13l4 4v14H3V3h1Zm3 0v7h10V3M7 21v-7h10v7',saved:'M4 3h13l4 4v14H3V3h1Zm3 0v7h10V3m-8 6 3 3 4-5',library:'M3 4h4v16H3Zm7 0h4v16h-4Zm6 2 4-1 4 14-4 1Z',loading:'M12 3a9 9 0 1 1-9 9'};
 return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[kind]||paths.save}/></svg>;
}
export default function SavedFilesPanel({anchor,dark,onClose,onOpen,onDelete}){
 const [files,setFiles]=React.useState([]),[query,setQuery]=React.useState(''),[loading,setLoading]=React.useState(true),[error,setError]=React.useState(''),[busy,setBusy]=React.useState(''),[confirm,setConfirm]=React.useState(null);
 const reload=React.useCallback(async()=>{setLoading(true);setError('');try{const data=await cloudRequest();setFiles(data.files||[]);}catch(e){setError(e.message);}finally{setLoading(false);}},[]);
 React.useEffect(()=>{reload();},[reload]);
 const open=async f=>{setBusy(f.id);setError('');try{const d=await cloudRequest('GET',null,f.id);if(onOpen(d.file))onClose(false);}catch(e){setError(e.message);}finally{setBusy('');}};
 const remove=async f=>{setBusy(f.id);setError('');try{await cloudRequest('POST',{action:'delete',id:f.id,revision:f.revision});setFiles(list=>list.filter(x=>x.id!==f.id));setConfirm(null);onDelete(f.id);}catch(e){setError(e.message);}finally{setBusy('');}};
 const tab=e=>{if(e.key!=='Tab')return;const all=[...e.currentTarget.querySelectorAll('button:not(:disabled),input')];if(!all.length)return;const i=all.indexOf(document.activeElement);e.preventDefault();all[(i+(e.shiftKey?-1:1)+all.length)%all.length]?.focus();};
 return <Popover anchor={anchor} onClose={onClose} dark={dark} width={340} role="dialog" label="Archivos guardados en la plataforma" className="hce-library" focusFirst="input" onKeyDown={tab}>
  <div className="hce-library-head"><strong>Archivos guardados</strong><button type="button" aria-label="Cerrar biblioteca" onClick={()=>onClose(true)}>×</button></div>
  <input aria-label="Buscar archivos guardados" placeholder="Buscar archivo..." value={query} onChange={e=>setQuery(e.target.value)}/>
  {loading?<p role="status">Cargando archivos…</p>:error?<div role="alert">{error} <button type="button" disabled={!!busy} onClick={reload}>Reintentar</button></div>:null}
  {!loading&&!error&&!files.length&&<p>Todavía no hay archivos guardados.</p>}
  <div className="hce-library-list">{files.filter(f=>f.name.toLowerCase().includes(query.toLowerCase())).map(f=><div className="hce-library-row" key={f.id}>
   <button type="button" className="hce-library-open" disabled={!!busy} onClick={()=>open(f)} title={f.name}><CloudSaveGlyph kind="saved"/><span>{f.name}<small>{Math.ceil(f.bytes/1024)} KB</small></span></button>
   {confirm===f.id?<><button type="button" disabled={!!busy} onClick={()=>remove(f)}>Eliminar</button><button type="button" onClick={()=>setConfirm(null)}>Cancelar</button></>:<button type="button" disabled={!!busy} aria-label={'Eliminar '+f.name} title="Eliminar del servidor" onClick={()=>setConfirm(f.id)}><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/></svg></button>}
  </div>)}</div>
  {confirm&&<p className="hce-library-warning">Se eliminará la copia del servidor y se cerrará su pestaña abierta.</p>}
  <p className="hce-library-note">Cierra las pestañas sin borrar la copia guardada. Solo Eliminar retira el archivo de tu cuenta.</p>
 </Popover>;
}
