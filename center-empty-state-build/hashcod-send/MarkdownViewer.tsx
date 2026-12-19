import React, { useEffect, useCallback, useRef, useState } from 'react';
import ViewerShell from './ViewerShell.tsx';
import { CodeViewIcon } from './icons.tsx';
import './viewers.css';

export const MARKDOWN_VIEW_MAX=5*1024*1024;
// Use the same deployed renderer and CSS as the editor, not a second Markdown implementation.
const CORE_URL='/components/code-editor/bundle-entry.js?v=20261201-hfm-visual-diagram1';
async function renderDocument(text){
 const {core}=await import(/* @vite-ignore */ CORE_URL);
 return core.tools.renderMarkdown(text,{readOnly:true});
}

export default function MarkdownViewer({file,src,sourceFile,downloadHref,onClose}:{file:any;src?:string;sourceFile?:any;downloadHref?:string;onClose:()=>void}){
 const [state,setState]=useState({status:'loading',html:'',error:''});
 const [dark,setDark]=useState(false);
 const container=useRef(null);
 const onCloseRef=useRef(onClose);onCloseRef.current=onClose;
 const close=useCallback(()=>onCloseRef.current(),[]);
 useEffect(()=>{
  let live=true;const abort=new AbortController();
  setState({status:'loading',html:'',error:''});
  (async()=>{
   if(Number(file.size)>MARKDOWN_VIEW_MAX)throw Error('El límite de visualización es de 5 MiB. Descarga el documento original.');
   let text;
   if(sourceFile)text=await sourceFile.text();
   else{
    const response=await fetch(src,{credentials:'same-origin',signal:abort.signal});
    if(!response.ok)throw Error('No se pudo abrir el documento.');
    text=await response.text();
   }
   if(!live)return;
   if(new Blob([text]).size>MARKDOWN_VIEW_MAX)throw Error('El documento supera el límite de visualización.');
   const html=await renderDocument(text);
   if(live)setState({status:'ready',html,error:''});
  })().catch(error=>{if(live&&error.name!=='AbortError')setState({status:'error',html:'',error:error.message||'No se pudo visualizar el documento.'});});
  return()=>{live=false;abort.abort();};
 },[file.name,file.size,src,sourceFile]);
 const click=e=>{
  const toggle=e.target.closest('button.hmt-toggle[data-trace-action="toggle"]');
  if(toggle&&container.current?.contains(toggle)){
   const row=toggle.closest('.hmt-row[data-trace-block]');
   if(!row)return;
   const open=toggle.getAttribute('aria-expanded')!=='true';
   toggle.setAttribute('aria-expanded',String(open));
   toggle.setAttribute('aria-label',open?'Contraer bloque Trace':'Expandir bloque Trace');
   for(const child of row.children)if(child.matches('.hmt-body,.hmt-more'))child.hidden=!open;
   return;
  }
  const anchor=e.target.closest('a[href^="#"]');
  if(anchor&&container.current?.contains(anchor)){
   e.preventDefault();const id=anchor.getAttribute('href').slice(1);
   const target=[...container.current.querySelectorAll('[id]')].find(node=>node.id===id);
   target?.scrollIntoView({block:'start'});
  }
 };
 return <ViewerShell label={'Visualización Markdown: '+file.name} icon={<CodeViewIcon/>} title={file.name} subtitle="Markdown · Vista de lectura" onClose={close}
 actions={<><button type="button" className="hsv-btn" aria-pressed={dark} onClick={()=>setDark(v=>!v)}>{dark?'Tema claro':'Tema oscuro'}</button>{downloadHref&&<a className="hsv-btn hsv-btn--primary" href={downloadHref} download={file.name}>Descargar .md</a>}</>}>
  {state.status==='loading'&&<div className="hsv-state" role="status"><span className="hsv-spinner" aria-hidden="true"/>Preparando visualización…</div>}
  {state.status==='error'&&<div className="hsv-state" role="alert">{state.error}</div>}
  {state.status==='ready'&&<div className={'hce-block hsv-markdown'+(dark?' is-dark':'')}><div ref={container} className="hce-md" aria-label="Documento Markdown renderizado" onClick={click} dangerouslySetInnerHTML={{__html:state.html}}/></div>}
 </ViewerShell>;
}
