import React from 'react';
import { renderSVG } from 'uqr';
import Popover from './Popover';
import MarkdownQRIcon from './MarkdownQRIcon';

function QrPanel({snapshot}){
 const [state,setState]=React.useState<any>({status:'loading'}),[remaining,setRemaining]=React.useState(20),[attempt,setAttempt]=React.useState(0);
 React.useEffect(()=>{
  let live=true;const abort=new AbortController();let ticker,renew;
  const start=performance.now();
  setState({status:'loading'});setRemaining(20);
  (async()=>{
   const res=await fetch('/api/hfm-qr',{method:'POST',credentials:'same-origin',cache:'no-store',signal:abort.signal,headers:{'Content-Type':'application/json','X-Requested-With':'XMLHttpRequest'},body:JSON.stringify({action:'issue',...snapshot})});
   const d=await res.json();if(!res.ok||!d.ok)throw Error(d.error||'No se pudo generar el QR.');
   if(!/^[a-f0-9]{48}$/.test(d.token)||!Number.isFinite(d.expiresAt)||!Number.isFinite(d.serverNow))throw Error('Respuesta QR inválida.');
   if(!live)return;
   // Subtract the entire request duration conservatively; server remains authoritative.
   const until=performance.now()+Math.max(0,Math.min(20000,d.expiresAt-d.serverNow-(performance.now()-start)));
   const url=location.origin+'/hfm/preview#'+d.token;
   const tick=()=>{
    if(!live)return;const ms=Math.max(0,until-performance.now());setRemaining(Math.ceil(ms/1000));
    if(ms<=0){clearInterval(ticker);setState({status:'expired'});renew=setTimeout(()=>{if(live)setAttempt(n=>n+1)},150);}
   };
   if(until<=performance.now()){setState({status:'error',error:'El QR venció antes de recibirlo. Intenta de nuevo.'});return;}
   setState({status:'ready',url});ticker=setInterval(tick,100);tick();
  })().catch(error=>{if(live&&error.name!=='AbortError')setState({status:'error',error:error.message||'No se pudo generar el QR.'});});
  return()=>{live=false;abort.abort();clearInterval(ticker);clearTimeout(renew);};
 },[snapshot,attempt]);
 const svg=React.useMemo(()=>state.status==='ready'?renderSVG(state.url,{ecc:'M',border:4,whiteColor:'#ffffff',blackColor:'#0a0a0a'}):'', [state]);
 return <div className="hfm-qr-panel">
  <strong>Compartir Markdown</strong><p className="hfm-qr-muted">{snapshot.name}</p>
  <div className="hfm-qr-art" aria-label="Código QR para abrir la visualización">
   {svg?<div className="hfm-qr-svg" dangerouslySetInnerHTML={{__html:svg}}/>:<span role="status">{state.status==='error'?'QR no disponible':state.status==='expired'?'Renovando…':'Generando QR…'}</span>}
  </div>
  <strong>Escanea para visualizar</strong>
  {state.status==='ready'&&<><span className="hfm-qr-time" aria-label={'Vence en '+remaining+' segundos'}>00:{String(remaining).padStart(2,'0')}</span><progress max="20" value={remaining} aria-label="Vigencia del QR"/></>}
  {state.status==='error'&&<p role="alert">{state.error}</p>}
  <p className="hfm-qr-muted">El enlace permite leer el documento a quien lo escanee. Vence cada 20 segundos y se renueva mientras esta ventana esté abierta.</p>
  {state.status==='error'&&<button type="button" onClick={()=>setAttempt(n=>n+1)}>Reintentar</button>}
 </div>;
}
export default function MarkdownQrButton({dark,onSnapshot}){
 const anchor=React.useRef(null),[snapshot,setSnapshot]=React.useState(null);
 const close=React.useCallback(focus=>{setSnapshot(null);if(focus)anchor.current?.focus();},[]);
 return <><button type="button" ref={anchor} className="hce-md-btn" data-md="share-qr" aria-label="Compartir visualización Markdown por QR" title="Compartir visualización Markdown por QR (20 s)" aria-haspopup="dialog" aria-expanded={Boolean(snapshot)} onMouseDown={e=>e.preventDefault()} onClick={()=>{if(snapshot)close(false);else{const next=onSnapshot?.();if(next)setSnapshot(next);}}}><MarkdownQRIcon/></button>
 {snapshot&&<Popover anchor={anchor} dark={dark} width={285} label="Compartir Markdown por QR" role="dialog" className="hfm-qr-popover" onClose={close} focusFirst="button"><QrPanel snapshot={snapshot}/></Popover>}</>;
}
