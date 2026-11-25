import React,{useEffect,useState} from 'react';
import { Dialog,DialogContent,DialogTrigger } from '../arc/dialog/dialog';
import { Button } from '../arc/button/button';
import { Checkbox } from '../animate-ui/checkbox-radix';
import { FolderLock, ShieldCheck } from 'lucide-react';
import '../arc/foundation.css';
const API='/api/hashcod-market';
export default function MarketAssetConsent(){
  const [open,setOpen]=useState(false),[items,setItems]=useState([]),[error,setError]=useState(''),[busy,setBusy]=useState(false),[selected,setSelected]=useState(null),[name,setName]=useState(''),[consent,setConsent]=useState(false);
  async function refresh(){const r=await fetch(API+'?assets=mine',{credentials:'same-origin',cache:'no-store'}),d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||'No se pudieron consultar tus activos.');setItems(d.assets||[]);}
  useEffect(()=>{if(open){setSelected(null);setError('');setBusy(true);refresh().catch(e=>setError(e.message)).finally(()=>setBusy(false));}},[open]);
  async function action(body){setBusy(true);setError('');try{const r=await fetch(API,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||'No se pudo guardar.');setSelected(null);setConsent(false);await refresh();}catch(e){setError(e.message);}finally{setBusy(false);}}
  return <Dialog open={open} onOpenChange={setOpen}><DialogTrigger asChild><Button type="button" variant="secondary" size="sm"><FolderLock size={16}/> Mis activos</Button></DialogTrigger><DialogContent title="Mis activos digitales" description="Autoriza o retira la inclusión de tus activos de Files en índices. No se comparte el archivo original." className="hm-market-consent-dialog">
    {error&&<p role="alert">{error}</p>}{busy&&<p role="status">Consultando…</p>}
    {!busy&&!items.length&&<p>No hay solicitudes vinculadas a tu cuenta. Presenta la solicitud de tokenización desde Files y completa su certificación.</p>}
    {items.map(x=><div className="hm-consent-item" key={x.request}><div><strong>{x.name}</strong><small>{x.asset?.active?'Autorizado':x.eligible?'Constancia vigente':'Pendiente de certificación'}</small></div>{x.asset?.active?<Button type="button" variant="secondary" size="sm" disabled={busy} onClick={()=>action({action:'asset-revoke',id:x.asset.id})}>Retirar</Button>:<Button type="button" size="sm" disabled={!x.eligible||busy} onClick={()=>{setSelected(x);setName('');setConsent(false);}}>Autorizar</Button>}</div>)}
    {selected&&<div className="hm-consent-form"><label>Nombre público<input value={name} maxLength={80} onChange={e=>setName(e.target.value)} placeholder="Nombre que verá el mercado"/></label><label className="hm-consent-check"><Checkbox className="hm-asset-check" checked={consent} onCheckedChange={v=>setConsent(v===true)}/> Declaro tener derechos suficientes y autorizo publicar el nombre y referencia de constancia para composición de índices. No implica venta ni cesión.</label><Button type="button" disabled={!consent||!name.trim()||busy} onClick={()=>action({action:'asset-consent',request:selected.request,name,consent:true})}><ShieldCheck size={16}/> Confirmar autorización</Button></div>}
  </DialogContent></Dialog>;
}