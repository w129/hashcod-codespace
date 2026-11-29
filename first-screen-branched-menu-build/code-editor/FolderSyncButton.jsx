import React from 'react';
import Popover from './Popover';

export default function FolderSyncButton({folder,ready,busy,persistent,supported,dark,onChoose,onUnlink,markdown=false}){
 const anchor=React.useRef(null);
 const [open,setOpen]=React.useState(false);
 const close=focus=>{setOpen(false);if(focus)anchor.current?.focus();};
 return <>
  <button ref={anchor} type="button" className={(markdown?'hce-md-btn':'hce-tool')+' hce-folder-sync'+(folder?' is-linked':'')} data-md={markdown?'sync':undefined} data-tool={markdown?undefined:'sync'} aria-label="Carpeta de sincronización" title={folder?'Carpeta vinculada: '+folder.name:'Configurar carpeta de sincronización'} aria-haspopup="menu" aria-expanded={open} disabled={!ready} onMouseDown={e=>e.preventDefault()} onClick={()=>setOpen(v=>!v)}>
   <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 0 0-13.7-5.7L3 8m0-5v5h5m-4 5a8 8 0 0 0 13.7 5.7L21 16m0 5v-5h-5"/></svg>
  </button>
  {open&&<Popover anchor={anchor} onClose={close} dark={dark} width={300} label="Carpeta de sincronización" className="hce-sync-menu">
   <div className="hce-sync-heading">Carpeta de sincronización</div>
   <div className="hce-sync-status"><strong>{folder?.name||'Sin carpeta vinculada'}</strong><small>{folder?'Destino de todos los guardados del editor.':'Elige una carpeta de tu computador.'}</small></div>
   {!supported?<p role="status">Este navegador no admite la escritura directa en carpetas. Puedes guardar archivos individualmente.</p>:<>
    {!persistent&&<p role="status">La configuración local no se pudo guardar; puede que debas elegir la carpeta de nuevo.</p>}
    <button type="button" role="menuitem" disabled={busy} onClick={onChoose}>{busy?'Procesando…':folder?'Cambiar carpeta':'Elegir carpeta'}</button>
    {folder&&<button type="button" role="menuitem" disabled={busy} onClick={onUnlink}>Desvincular carpeta</button>}
   </>}
   <small className="hce-sync-note">Guardar o Ctrl+S crea o reemplaza el archivo de la misma ruta. No se envía a la nube.</small>
  </Popover>}
 </>;
}
