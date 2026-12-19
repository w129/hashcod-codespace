import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Database, Download, FileArchive, LoaderCircle, Search, ShieldCheck, UploadCloud } from 'lucide-react';
import { formatCedula } from '../checkout-data';
import './dgii-registry.css';

// Negocio › Listado DGII. El administrador sube el «Listado de RNC» oficial (DGII_RNC.zip, descargado en su navegador: la
// DGII no permite la descarga automatizada) y la verificación de cédula del Pro responde en local, sin enviar la cédula a
// terceros (dgii-registry-lib.php, docs/PRO_CEDULA.md). Subida por trozos de 4 MB como el buzón.
const ENDPOINT = '/api/admin/dgii-listado';
const DGII_ZIP = 'https://dgii.gov.do/app/WebApps/Consultas/RNC/DGII_RNC.zip';
const STALE_DAYS = 30;

async function call(body) {
  const r = await fetch(ENDPOINT, { method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d?.ok) throw new Error(d?.error || `Error ${r.status}`);
  return d;
}

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

const nf = new Intl.NumberFormat('es');
function age(ts) {
  const days = Math.floor((Date.now() / 1000 - ts) / 86400);
  return days <= 0 ? 'hoy' : days === 1 ? 'ayer' : `hace ${days} días`;
}

function Tester() {
  const [value, setValue] = useState(''), [state, setState] = useState(null);
  async function test(event) {
    event.preventDefault();
    setState({ busy: true });
    try {
      const r = await fetch('/api/pro/cedula', { method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ cedula: value }) });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || `Error ${r.status}`);
      setState({ result: d });
    } catch (e) { setState({ error: e.message }); }
  }
  const r = state?.result;
  const source = { listado: 'listado cargado', api: 'MegaPlus (respaldo)' }[r?.dgii?.source] || '';
  return <form className="hdgii-test" onSubmit={test}>
    <label className="hadm-field"><span>Probar una cédula</span>
      <div className="hdgii-test-row"><input inputMode="numeric" value={value} maxLength={13} placeholder="000-0000000-0" onChange={e => setValue(formatCedula(e.target.value))}/>
        <button type="submit" className="hadm-btn" disabled={value.replace(/\D/g, '').length !== 11 || state?.busy}>{state?.busy ? <LoaderCircle size={16} className="hdgii-spin"/> : <Search size={16}/>} Verificar</button></div></label>
    {state?.error && <p className="hdgii-msg" data-tone="bad" role="alert"><AlertCircle size={16}/>{state.error}</p>}
    {r && <p className="hdgii-msg" data-tone={r.valid ? 'ok' : 'bad'} role="status">{r.valid ? <CheckCircle2 size={16}/> : <AlertCircle size={16}/>}
      {r.dgii?.status === 'found' ? `Inscrita en la DGII: ${r.dgii.name}${r.dgii.state ? ' · ' + r.dgii.state.toLowerCase() : ''}` : r.valid ? (r.dgii?.status === 'not_found' ? 'Válida, no inscrita como contribuyente' : 'Válida por el dígito verificador') : 'No es una cédula válida'}
      {source && <small>Fuente: {source}</small>}</p>}
  </form>;
}

export default function DgiiRegistryView() {
  const [status, setStatus] = useState(null), [loadError, setLoadError] = useState('');
  const [job, setJob] = useState(null);   // { name, sent, size, phase: 'upload'|'process'|'done'|'error', error, result }
  const [drag, setDrag] = useState(false);
  const input = useRef(null);

  const refresh = () => call({ action: 'status' }).then(setStatus).catch(e => setLoadError(e.message));
  useEffect(() => { refresh(); }, []);

  async function upload(file) {
    if (!file) return;
    if (!/\.(zip|txt|csv)$/i.test(file.name)) { setJob({ phase: 'error', error: 'Elige el archivo DGII_RNC.zip (o el .txt que contiene).' }); return; }
    setJob({ name: file.name, sent: 0, size: file.size, phase: 'upload' });
    try {
      const begin = await call({ action: 'begin', size: file.size, name: file.name });
      for (let n = 0, offset = 0; offset < file.size; n++, offset += begin.chunk) {
        const data = toBase64(await file.slice(offset, offset + begin.chunk).arrayBuffer());
        for (let attempt = 0; ; attempt++) {
          try { await call({ action: 'chunk', upload: begin.upload, n, data }); break; }
          catch (e) { if (attempt >= 2) throw e; await new Promise(r => setTimeout(r, 800 * (attempt + 1))); }
        }
        setJob(j => ({ ...j, sent: Math.min(file.size, offset + begin.chunk) }));
      }
      setJob(j => ({ ...j, phase: 'process' }));
      const done = await call({ action: 'finish', upload: begin.upload, name: file.name });
      setJob(j => ({ ...j, phase: 'done', result: done.registry }));
      refresh();
    } catch (e) { setJob(j => ({ ...j, phase: 'error', error: e.message })); }
    if (input.current) input.current.value = '';
  }

  const reg = status?.registry;
  const stale = reg && (Date.now() / 1000 - reg.loadedAt) / 86400 > STALE_DAYS;
  const busy = job && (job.phase === 'upload' || job.phase === 'process');
  const pct = job?.size ? Math.round(job.sent / job.size * 100) : 0;

  return <section className="hadm-grid hdgii" aria-label="Listado de contribuyentes de la DGII">
    <header className="hadm-card hdgii-head">
      <div className="hdgii-head-icon"><ShieldCheck size={22} aria-hidden="true"/></div>
      <div><span className="hdgii-eyebrow">HASHCOD / ADMIN · NEGOCIO</span><h1>Listado DGII</h1>
        <p className="hadm-note">Con el listado oficial de contribuyentes cargado, la verificación de cédula del pago Premium+ responde aquí mismo, sin enviar la cédula a terceros.</p></div>
    </header>

    {loadError && <p className="hdgii-msg" data-tone="bad" role="alert"><AlertCircle size={16}/>{loadError}</p>}

    <section className="hadm-card hdgii-status" aria-label="Estado del listado">
      <header className="hadm-card-head"><h2><Database size={17} aria-hidden="true"/> Estado</h2></header>
      {!status ? <p className="hadm-note"><LoaderCircle size={15} className="hdgii-spin"/> Cargando…</p>
        : !status.enabled ? <p className="hdgii-msg" data-tone="bad"><AlertCircle size={16}/>El almacenamiento compartido (PostgreSQL) no está configurado: no se puede cargar el listado.</p>
        : reg ? <div className="hdgii-stats">
            <div><strong>{nf.format(reg.cedulas)}</strong><span>cédulas de persona</span></div>
            <div><strong>{age(reg.loadedAt)}</strong><span>{new Date(reg.loadedAt * 1000).toLocaleString('es')}</span></div>
            <div><strong className="hdgii-file">{reg.file}</strong><span>{nf.format(reg.lines)} líneas · {reg.seconds} s</span></div>
          </div>
        : <p className="hdgii-msg" data-tone="info"><AlertCircle size={16}/>Aún no hay listado cargado. Mientras tanto, la verificación consulta el servicio de MegaPlus.</p>}
      {stale && <p className="hdgii-msg" data-tone="warn"><AlertCircle size={16}/>El listado tiene más de {STALE_DAYS} días. La DGII lo actualiza a diario: conviene subir uno nuevo.</p>}
      {status?.enabled && <Tester/>}
    </section>

    {status?.enabled && <section className="hadm-card" aria-label="Subir listado">
      <header className="hadm-card-head"><h2><UploadCloud size={17} aria-hidden="true"/> {reg ? 'Actualizar listado' : 'Cargar listado'}</h2></header>
      <ol className="hdgii-steps">
        <li><span>1</span><p>Descarga el listado oficial en tu navegador: <a href={DGII_ZIP} target="_blank" rel="noopener noreferrer"><Download size={14}/> DGII_RNC.zip</a> (DGII · «Listado de RNC»).</p></li>
        <li><span>2</span><p>Súbelo aquí tal cual, sin descomprimir. Se guardan solo las cédulas de persona, su estado y el nombre enmascarado.</p></li>
      </ol>
      <div className={'hdgii-drop' + (drag ? ' hdgii-drop-on' : '')} onDragOver={e => { e.preventDefault(); if (!busy) setDrag(true); }} onDragLeave={() => setDrag(false)}
        onDrop={e => { e.preventDefault(); setDrag(false); if (!busy) upload(e.dataTransfer.files?.[0]); }}>
        <FileArchive size={26} aria-hidden="true"/>
        <strong>{busy ? job.name : 'Arrastra DGII_RNC.zip aquí'}</strong>
        <span>{busy ? (job.phase === 'upload' ? `Subiendo… ${pct} %` : 'Procesando el listado… puede tardar un minuto') : 'o selecciónalo en tu equipo · .zip o .txt · hasta 300 MB'}</span>
        {busy && <div className="hdgii-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={job.phase === 'upload' ? pct : 100}><i style={{ width: `${job.phase === 'upload' ? pct : 100}%` }} data-processing={job.phase === 'process' || undefined}/></div>}
        <label className="hadm-btn hdgii-pick">{busy ? <LoaderCircle size={16} className="hdgii-spin"/> : <UploadCloud size={16}/>} Seleccionar archivo
          <input ref={input} type="file" accept=".zip,.txt,.csv,application/zip,text/plain" disabled={busy} onChange={e => upload(e.target.files?.[0])}/></label>
      </div>
      {job?.phase === 'done' && <p className="hdgii-msg" data-tone="ok" role="status"><CheckCircle2 size={16}/>Listado cargado: {nf.format(job.result.cedulas)} cédulas de {nf.format(job.result.lines)} líneas en {job.result.seconds} s. Ya está en uso.</p>}
      {job?.phase === 'error' && <p className="hdgii-msg" data-tone="bad" role="alert"><AlertCircle size={16}/>{job.error}</p>}
    </section>}
  </section>;
}
