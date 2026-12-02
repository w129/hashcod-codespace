import React from 'react';
const ports=Array.from({length:10},(_,i)=>47615+i);
async function request(url,body,timeout=25000){
 const res=await fetch(url,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined,cache:'no-store',signal:AbortSignal.timeout(timeout)});
 if(!res.ok)throw Error('No se pudo completar la operación. Comprueba VirtualBox y el agente local.');
 return res.json();
}
async function connect(){
 const found=await Promise.all(ports.map(async p=>{try{const base='http://127.0.0.1:'+p;const hello=await request(base+'/hashcod-agent/hello',null,1200);return hello.name==='hashcod-local-agent'&&hello.virtualbox===true?base:null;}catch{return null;}}));
 const base=found.find(Boolean);if(!base)throw Error('Instala o actualiza Hashcod Local Agent y ejecuta VirtualBox en tu equipo.');
 const pair=await request(base+'/hashcod-agent/pair',{scope:'virtualbox'},120000);if(!pair.token)throw Error('Conexión no autorizada.');
 return {base,token:pair.token};
}
async function compactImage(src){
 const image=new Image();image.src=src;await image.decode();
 const c=document.createElement('canvas'),ratio=Math.min(1,1000/image.width,700/image.height);
 c.width=Math.max(1,Math.round(image.width*ratio));c.height=Math.max(1,Math.round(image.height*ratio));
 const ctx=c.getContext('2d');ctx.drawImage(image,0,0,c.width,c.height);
 for(const quality of [.82,.65,.45,.25]){const data=c.toDataURL('image/jpeg',quality);if(data.length<=350000)return data;}
 throw Error('La captura supera el límite del documento.');
}
const icons={connect:'M8 3v6m8-6v6M5 9h14v3a7 7 0 0 1-14 0zm7 10v3',start:'m8 5 12 7-12 7z',pause:'M9 5v14M15 5v14',resume:'m8 5 12 7-12 7z',reset:'M4 12a8 8 0 1 1 3 6M4 4v8h8',shutdown:'M12 3v9M6 6a9 9 0 1 0 12 0',save:'M4 4h14l2 2v14H4zM8 4v6h8V4M8 20v-6h8v6',capture:'M3 7h4l2-3h6l2 3h4v13H3zM15 13a3 3 0 1 1-6 0 3 3 0 0 1 6 0',list:'M4 6h16M4 12h16M4 18h16',close:'m6 6 12 12M18 6 6 18'};
function Icon({name}){return <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icons[name]}/></svg>;}
export default function VirtualBoxPanel({onClose,onCapture}){
 const [connection,setConnection]=React.useState(null),[machines,setMachines]=React.useState([]),[selected,setSelected]=React.useState(''),[busy,setBusy]=React.useState(false),[error,setError]=React.useState(''),[screen,setScreen]=React.useState('');
 const alive=React.useRef(true),lock=React.useRef(false);
 React.useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 const call=(c,op,id)=>request(c.base+'/hashcod-agent/virtualbox',{token:c.token,op,id});
 const refresh=async c=>{const result=await call(c,'list');if(!alive.current)return;setMachines(result.machines||[]);setSelected(prev=>result.machines.some(m=>m.id===prev)?prev:result.machines[0]?.id||'');};
 const action=async op=>{
   if(lock.current)return;lock.current=true;setBusy(true);setError('');
   try{
    if(op==='connect'){const c=await connect();if(!alive.current)return;setConnection(c);await refresh(c);return;}
    if(op==='list'){await refresh(connection);return;}
    if(!selected||!connection)return;
    if(op==='reset'&&!window.confirm('¿Reiniciar la máquina virtual? Puedes perder datos sin guardar.'))return;
    const result=await call(connection,op,selected);if(!alive.current)return;
    if(op==='capture'){const image=await compactImage(result.image);if(!alive.current)return;setScreen(result.image);if(!onCapture(image))throw Error('No se insertó: bloque eliminado, duplicado o documento demasiado grande.');}
    else await refresh(connection);
   }catch(e){if(alive.current)setError(e.message||'Error de VirtualBox.');}
   finally{lock.current=false;if(alive.current)setBusy(false);}
 };
 const current=machines.find(x=>x.id===selected);
 return <section className="hce-vbox-panel" aria-label="VirtualBox local">
  <header><strong>VirtualBox</strong><small>{connection?'Agente conectado':'Motor local'}</small><button type="button" title="Cerrar" aria-label="Cerrar VirtualBox" onClick={onClose}><Icon name="close"/></button></header>
  {!connection?<div className="hce-vbox-body"><p>Controla las máquinas reales de tu equipo. Instala VirtualBox y el Hashcod Local Agent actualizado.</p><button type="button" disabled={busy} onClick={()=>action('connect')}><Icon name="connect"/> {busy?'Autoriza en el agente…':'Conectar equipo'}</button></div>:<div className="hce-vbox-body">
   <label>Máquina virtual<select value={selected} disabled={busy} onChange={e=>{setSelected(e.target.value);setScreen('');}}><option value="" disabled>Seleccionar máquina</option>{machines.map(m=><option key={m.id} value={m.id}>{m.name}{m.running?' · activa':''}</option>)}</select></label>
   <div className="hce-vbox-actions">{[['list','Actualizar',false],['start','Iniciar en VirtualBox',!current||current.running],['pause','Pausar',!current],['resume','Reanudar',!current],['reset','Reiniciar',!current],['shutdown','Apagado ACPI',!current],['save','Guardar estado',!current],['capture','Capturar e insertar Markdown',!current]].map(([op,label,disabled])=><button key={op} type="button" title={label} aria-label={label} disabled={busy||disabled} onClick={()=>action(op)}><Icon name={op}/></button>)}</div>
   <div className="hce-vbox-screen">{screen?<img src={screen} alt="Última captura real de la máquina virtual"/>:<span>La consola interactiva se abre en VirtualBox nativo. Captura su pantalla con el botón de cámara.</span>}</div>
   <small>{busy?'Procesando…':current?.running?'Máquina activa':'Selecciona o inicia una máquina'}</small>
  </div>}
  {error&&<p role="alert" className="hce-vbox-error">{error}</p>}
 </section>;
}
