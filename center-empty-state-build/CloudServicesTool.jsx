import React, {useCallback,useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {ArrowUpRight,Check,RefreshCw,ShieldCheck,X} from 'lucide-react';
import CloudServicesIcon from './CloudServicesIcon';
import {readCloudServicesStatus} from './cloud-services-client';
import './cloud-services.css';

function PlatformMark() {
  return <svg viewBox="0 0 512 512" width="32" height="32" fill="none" aria-hidden="true"><path d="M128 344H80C60.118 344 44 327.882 44 308V104C44 84.118 60.118 68 80 68H432C451.882 68 468 84.118 468 104V308C468 327.882 451.882 344 432 344H384" stroke="currentColor" strokeWidth="34" strokeLinecap="round" strokeLinejoin="round"/><path d="M247.5 278.5C251.2 272.1 260.8 272.1 264.5 278.5L380.5 448.2C384.5 454.9 379.7 460 372 460H140C132.3 460 127.5 454.9 131.5 448.2L247.5 278.5Z" fill="currentColor"/></svg>;
}

export default function CloudServicesTool({onClose}) {
  const dialog=useRef(null), pending=useRef(null), revision=useRef(0), close=useRef(onClose);
  close.current=onClose;
  const [state,setState]=useState({phase:'checking',error:''}), [frame,setFrame]=useState(null), [frameError,setFrameError]=useState('');
  const refresh=useCallback(async()=>{
    const current=++revision.current; pending.current?.abort();
    const controller=new AbortController(); pending.current=controller;
    setState(old=>({...old,phase:'checking',error:''}));
    const timeout=setTimeout(()=>controller.abort(),15000);
    try {
      const next=await readCloudServicesStatus(controller.signal);
      if(current!==revision.current||controller.signal.aborted) return;
      setState({...next,phase:next.ready?'ready':next.configured?'offline':'unconfigured',error:''});
      setFrame(next.ready?next.workspaceId:null); setFrameError('');
    } catch(error) {
      if(current!==revision.current) return;
      setFrame(null); setState({phase:'error',error:controller.signal.aborted?'La comprobación tardó demasiado. Vuelve a intentarlo.':error.message||'No se pudo comprobar la conexión.'});
    } finally { clearTimeout(timeout); }
  },[]);
  useEffect(()=>{
    const previous=document.activeElement, el=dialog.current;
    el.showModal(); document.body.classList.add('hcs-open');
    const cancel=e=>{e.preventDefault();close.current();}; el.addEventListener('cancel',cancel);
    const focus=()=>{if(!document.hidden) void refresh();};
    const visibility=()=>{if(document.hidden){revision.current++;pending.current?.abort();setState(s=>({...s,phase:'checking'}));}else void refresh();};
    window.addEventListener('focus',focus);document.addEventListener('visibilitychange',visibility);void refresh();
    return ()=>{revision.current++;pending.current?.abort();window.removeEventListener('focus',focus);document.removeEventListener('visibilitychange',visibility);el.removeEventListener('cancel',cancel);el.close();document.body.classList.remove('hcs-open');if(previous?.isConnected)previous.focus?.({preventScroll:true});};
  },[refresh]);
  const ready=state.phase==='ready', checking=state.phase==='checking';
  return createPortal(<dialog ref={dialog} className="hcs-dialog" aria-labelledby="hcs-title" aria-describedby="hcs-description">
    <header className="hcs-header"><div className="hcs-brand"><PlatformMark/><div><h2 id="hcs-title">Hashcod <span>Cloud Services</span></h2><p>Tu entorno de desarrollo en la nube</p></div></div><div className="hcs-header-actions"><span className="hcs-status" role="status"><i/>{checking?'Comprobando':ready?'Conectado':'Sin conexión'}</span><button type="button" aria-label="Comprobar conexión" disabled={checking} onClick={refresh}><RefreshCw size={17}/></button>{ready&&<a href="/cloud-services/" target="_blank" rel="noopener noreferrer" aria-label="Abrir consola en otra pestaña"><ArrowUpRight size={18}/></a>}<button type="button" aria-label="Cerrar Cloud Services" onClick={onClose}><X size={20}/></button></div></header>
    <div className="hcs-workspace"><aside className="hcs-sidebar"><div className="hcs-sidebar-label">WORKSPACE</div><div className="hcs-sidebar-active"><CloudServicesIcon/>Cloud Services</div><div className="hcs-sidebar-label">PROVEEDORES COMPATIBLES</div>{['AWS','Microsoft Azure','Google Cloud'].map(name=><div className="hcs-provider" key={name}><span aria-hidden="true">◇</span>{name}</div>)}<div className="hcs-sidebar-bottom"><ShieldCheck size={17}/>Entorno privado por cuenta</div></aside>
      <main className="hcs-main" aria-busy={checking}><p className="hcs-description" id="hcs-description">Servicios emulados compatibles con AWS, Azure y Google Cloud para desarrollar y probar tus aplicaciones.</p>
        {frame&&<iframe key={frame} src="/cloud-services/" title="Consola privada de Hashcod Cloud Services" className={`hcs-console${ready?'':' hcs-console-hidden'}`} referrerPolicy="same-origin" onError={()=>setFrameError('No se pudo cargar la consola. Comprueba la conexión.')}/>}
        {(!ready||frameError)&&<section className="hcs-welcome"><div className="hcs-emblem"><CloudServicesIcon/></div><span className="hcs-eyebrow">HASHCOD CLOUD SERVICES</span><h3>{checking?'Conectando con tu entorno':state.phase==='unconfigured'?'Tu nube empieza aquí':'Reconecta con tu espacio'}</h3><p role={state.error||frameError?'alert':'status'}>{state.error||frameError||(checking?'Estamos verificando tu cuenta y la disponibilidad de la consola.':state.phase==='unconfigured'?'Tu cuenta todavía no tiene un entorno asignado. El administrador debe activar tu instancia privada para comenzar.':'Tu entorno está asignado, pero no responde en este momento. Tus recursos no se sustituyen por datos de demostración.')}</p><button type="button" className="hcs-primary" disabled={checking} onClick={refresh}><RefreshCw size={16}/>{checking?'Comprobando conexión…':'Reintentar conexión'}</button><div className="hcs-features">{['Almacenamiento y bases de datos','Mensajería y servicios','Consola Floci integrada'].map(label=><span key={label}><Check size={14}/>{label}</span>)}</div></section>}
      </main></div><footer className="hcs-footer"><span>Hashcod Codespace</span><span>Powered by Floci · Entorno de desarrollo</span></footer>
  </dialog>,document.body);
}
