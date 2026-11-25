import React,{useEffect,useState} from 'react';
import { Dialog,DialogContent,DialogTrigger } from '../arc/dialog/dialog';
import { Button } from '../arc/button/button';
import { Checkbox } from '../animate-ui/checkbox-radix';
import { FolderSearch, ShieldCheck, Layers, Search } from 'lucide-react';
export default function AssetComposer({members=[],onChange,disabled,locked=false}) {
  const [open,setOpen]=useState(false),[assets,setAssets]=useState([]),[q,setQ]=useState(''),[error,setError]=useState(''),[loading,setLoading]=useState(false);
  useEffect(()=>{if(!open)return;const abort=new AbortController();setLoading(true);setError('');fetch('/api/admin/market?assets=eligible',{credentials:'same-origin',signal:abort.signal,cache:'no-store'}).then(async r=>{const d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||'No se pudieron cargar los activos');setAssets(d.assets||[]);}).catch(e=>{if(!abort.signal.aborted)setError(e.message);}).finally(()=>{if(!abort.signal.aborted)setLoading(false);});return()=>abort.abort();},[open]);
  function toggle(id,checked){if(locked)return;const ids=members.map(m=>m.id).filter(x=>x!==id);if(checked)ids.push(id);ids.sort();if(ids.length>25)return;const n=ids.length,b=Math.floor(10000/Math.max(1,n));onChange(ids.map((id,i)=>({id,weight:b+(i<10000-b*n?1:0)})));}
  const matches=assets.filter(a=>(a.name+' '+a.constancia).toLowerCase().includes(q.toLowerCase()));
  return <div className="hm-asset-composer"><div className="hm-asset-head"><Layers size={20}/><div><strong>Composición del índice</strong><span>{members.length} activos · ponderación inicial equitativa · base 1,000 puntos</span></div></div>
    <Dialog open={open} onOpenChange={setOpen}><DialogTrigger asChild><Button type="button" disabled={disabled} variant="secondary"><FolderSearch size={17}/> Seleccionar desde Files</Button></DialogTrigger>
    <DialogContent title="Files · Activos digitales" description="Solo activos autorizados y con constancia vigente." className="hm-asset-dialog"><label className="hm-asset-search"><Search size={16}/><input placeholder="Buscar activo o constancia" value={q} onChange={e=>setQ(e.target.value)} aria-label="Buscar activo"/></label>
    {loading&&<p role="status">Cargando activos…</p>}{error&&<p role="alert">{error}</p>}{!loading&&!error&&!matches.length&&<div className="hm-asset-empty"><strong>Todavía no hay activos autorizados</strong><span>Un activo aparece aquí cuando su titular lo autoriza en su cuenta, en Mercado › Mis activos, con una solicitud de tokenización completada y constancia vigente. Mientras tanto puedes crear el índice con cotizaciones reales de Coinbase Exchange (motor Python continuo).</span></div>}
    <div className="hm-asset-list">{matches.map(a=><div className="hm-asset-item" key={a.id}><ShieldCheck size={20}/><div><strong>{a.name}</strong><small>{a.constancia}</small></div><Checkbox className="hm-asset-check" aria-label={'Seleccionar '+a.name} disabled={locked} checked={members.some(m=>m.id===a.id)} onCheckedChange={v=>toggle(a.id,v===true)}/></div>)}</div><Button type="button" onClick={()=>setOpen(false)}>Confirmar {members.length} activos</Button></DialogContent></Dialog>
    {members.map(m=><div className="hm-asset-weight" key={m.id}><span>{assets.find(a=>a.id===m.id)?.name||m.id}</span><strong>{(m.weight/100).toFixed(2)}%</strong></div>)}
    <small>La composición queda fijada al guardar. Para otra composición crea un nuevo símbolo; así se protege el historial.</small>
  </div>;
}