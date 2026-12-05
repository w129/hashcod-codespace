import React, { useEffect, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { AlertCircle, Building2, CheckCircle2, Download, FileText, LoaderCircle, RefreshCw, Search, ShieldAlert, ShieldCheck, Trash2, UserRound } from 'lucide-react';
import { faceSvg } from '../notionist-face.js';
import IntakeIcon from '../IntakeIcon';
import { fetchWithActionProof } from './adminPasskey';
import './mrn-admin.css';
import './intake-admin.css';

// Admin › Negocio › Entregas firmadas (D5): lo que la gente envía desde «Inicia sesión» (IntakeWindow.jsx, docs/SIGNED_INTAKE.md).
// La lista no lleva datos personales (están cifrados con ML-KEM-1024 + AES-256-GCM); al abrir un envío el servidor comprueba la firma
// Dilithium-5 (ML-DSA-87) y cada huella, descifra y lo marca como visto. Un archivo solo se entrega si su firma y su cifrado cuadran.
// Lista + detalle con las tarjetas de MrnView (bloques maestro-detalle de Watermelon UI, adaptados).
const ENDPOINT = '/api/admin/intake';
const dateTime = iso => new Date(iso).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' });
const fmtBytes = n => (n >= 1048576 ? `${(n / 1048576).toFixed(1).replace('.', ',')} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);
const CHECKS = { signature: 'Firma ML-DSA-87', manifest: 'Manifiesto firmado', publicKey: 'Clave pública', personal: 'Datos cifrados', kem: 'Encapsulado ML-KEM-1024' };

async function json(response) {
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) throw new Error(data?.error || `Error ${response.status}`);
  return data;
}

function Face({ name, id }) {
  const html = useMemo(() => faceSvg(name, `ia-${id}`), [name, id]);
  return <span className="hia-face" aria-hidden="true" dangerouslySetInnerHTML={{ __html: html }} />;
}

function Detail({ id, onChanged, onDeleted }) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [confirm, setConfirm] = useState(false);
  useEffect(() => {
    const c = new AbortController();
    setData(null); setError(''); setConfirm(false);
    fetch(`${ENDPOINT}/open?id=${encodeURIComponent(id)}`, { credentials: 'same-origin', cache: 'no-store', signal: c.signal }).then(json)
      .then(d => { setData(d); onChanged(id); }).catch(e => { if (!c.signal.aborted) setError(e.message); });
    return () => c.abort();
  }, [id]);   // eslint-disable-line react-hooks/exhaustive-deps
  async function remove() {
    setBusy(true); setError('');
    try { await json(await fetchWithActionProof(`${ENDPOINT}/delete`, { id }, 'intake-delete', id)); onDeleted(id); }
    catch (e) { setError(e.message); setBusy(false); }
  }
  function saveReceipt() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data.receipt, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = `recibo-${id}.json`; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  if (error && !data) return <section className="hadm-card"><p className="hmrn-msg" data-tone="bad" role="alert"><AlertCircle size={15}/>{error}</p></section>;
  if (!data) return <section className="hadm-card"><p className="hadm-note"><LoaderCircle size={15} className="hmrn-spin"/> Comprobando la firma y descifrando…</p></section>;
  const p = data.personal || {}, m = data.manifest, ok = data.verify.ok, empresa = m.holderType === 'empresa';
  return <section className="hadm-card hia-detail" aria-label="Detalle del envío" data-intake-admin="detail">
    <header className="hia-detail-head">
      <Face name={m.avatar} id={`d-${id}`} />
      <div><h2>{empresa ? p.company : p.name}</h2><small className="hmrn-mono">{id} · {dateTime(m.receivedAt)}</small></div>
      <span className="hmrn-badge" data-tone={ok ? 'ok' : 'bad'} data-intake-admin="verify">{ok ? 'Firma válida' : 'No cuadra'}</span>
    </header>
    <p className="hmrn-msg" data-tone={ok ? 'ok' : 'bad'} role="status">{ok ? <ShieldCheck size={15}/> : <ShieldAlert size={15}/>}
      {ok ? 'La firma Dilithium-5 y todas las huellas cuadran: el envío no cambió desde que llegó.' : 'Algo guardado no cuadra con la firma. No te fíes de este envío; los archivos alterados no se entregan.'}</p>
    <dl className="hmrn-facts">
      {empresa && <div><dt>Razón social</dt><dd>{p.company}</dd></div>}
      {empresa && <div><dt>RNC</dt><dd className="hmrn-mono">{p.rnc}</dd></div>}
      <div><dt>{empresa ? 'Quien envía' : 'Nombre'}</dt><dd>{p.name}</dd></div>
      <div><dt>Teléfono</dt><dd className="hmrn-mono">{p.phone}</dd></div>
      <div><dt>Cédula</dt><dd className="hmrn-mono">{p.cedula}</dd></div>
      <div><dt>Tipo</dt><dd>{empresa ? 'Empresa' : 'Persona'}</dd></div>
    </dl>
    {p.message && <blockquote className="hia-message">{p.message}</blockquote>}
    <ul className="hia-files" aria-label="Archivos">{data.files.map(f => {
      const good = data.verify.checks[`file${f.n}`] !== false;
      return <li key={f.n} data-intake-admin="file">
        <FileText size={16} aria-hidden="true"/>
        <span className="hia-file-main"><strong>{f.name}</strong><small>{fmtBytes(f.size)} · SHA-512 <span className="hmrn-mono" title={f.sha512}>{f.sha512.slice(0, 16)}…</span></small></span>
        {good ? <a className="hadm-btn" href={`${ENDPOINT}/file?id=${encodeURIComponent(id)}&n=${f.n}`} download={f.name}><Download size={15}/> Bajar</a>
          : <span className="hmrn-badge" data-tone="bad">Alterado</span>}
      </li>; })}</ul>
    <details className="hia-checks"><summary>Comprobaciones y cifrado</summary>
      <ul>{Object.entries(data.verify.checks).map(([k, v]) => <li key={k} data-tone={v ? 'ok' : 'bad'}>{v ? <CheckCircle2 size={14}/> : <AlertCircle size={14}/>}{CHECKS[k] || `Archivo ${Number(k.slice(4)) + 1}`}</li>)}</ul>
      <p className="hadm-note">{m.encryption.kem} → {m.encryption.kdf} → {m.encryption.aead}. Firma {m.signature.algorithm} ({m.signature.name}), clave pública SHA3-256 <span className="hmrn-mono">{m.signature.publicKeySha3.slice(0, 24)}…</span></p>
    </details>
    {error && <p className="hmrn-msg" data-tone="bad" role="alert"><AlertCircle size={15}/>{error}</p>}
    <div className="hmrn-actions hia-actions">
      <button type="button" className="hadm-btn" onClick={saveReceipt}><Download size={15}/> Recibo firmado (.json)</button>
      {confirm ? <span className="hia-confirm"><span>¿Borrar el envío y sus archivos?</span>
        <button type="button" className="hadm-btn hia-danger" disabled={busy} onClick={remove} data-intake-admin="confirm-delete">{busy ? <LoaderCircle size={15} className="hmrn-spin"/> : <Trash2 size={15}/>} Borrar</button>
        <button type="button" className="hadm-btn" disabled={busy} onClick={() => setConfirm(false)}>Cancelar</button></span>
        : <button type="button" className="hadm-btn" onClick={() => setConfirm(true)} data-intake-admin="delete"><Trash2 size={15}/> Borrar</button>}
    </div>
  </section>;
}

export default function IntakeView() {
  const reduced = useReducedMotion();
  const [data, setData] = useState(null), [error, setError] = useState(''), [loading, setLoading] = useState(true);
  const [q, setQ] = useState(''), [selected, setSelected] = useState(''), [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    setLoading(true); setError('');
    fetch(ENDPOINT, { credentials: 'same-origin', cache: 'no-store', signal: c.signal }).then(json).then(setData)
      .catch(e => { if (!c.signal.aborted) setError(e.message); }).finally(() => { if (!c.signal.aborted) setLoading(false); });
    return () => c.abort();
  }, [refresh]);
  const items = (data?.items || []).filter(i => !q.trim() || i.id.toLowerCase().includes(q.trim().toLowerCase()));
  const markSeen = id => setData(d => d && { ...d, items: d.items.map(i => i.id === id ? { ...i, seen: true } : i) });

  return <motion.section initial={reduced ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .2 }} className="hadm-grid hmrn hia" aria-label="Entregas firmadas" data-intake-admin="view">
    <header className="hadm-card hmrn-head">
      <div className="hmrn-head-icon hia-head-icon"><IntakeIcon size={24} /></div>
      <div><span className="hmrn-eyebrow">HASHCOD / ADMIN</span><h1>Entregas firmadas (D5)</h1>
        <p className="hadm-note">Lo que envían desde «Inicia sesión», sin cuenta. Al llegar, datos y archivos se cifran con ML-KEM-1024 + AES-256-GCM y el envío se firma con Dilithium-5 (ML-DSA-87). Al abrir uno se comprueba la firma y se descifra.</p></div>
      <button type="button" className="hadm-btn" onClick={() => setRefresh(n => n + 1)} disabled={loading}><RefreshCw size={15} className={loading ? 'hmrn-spin' : undefined}/> Actualizar</button>
    </header>
    {data && <div className="hmrn-stats">
      <div><strong>{data.items.length}</strong><span>envíos guardados</span></div>
      <div><strong>{data.items.filter(i => !i.seen).length}</strong><span>sin abrir</span></div>
      <div><strong>{fmtBytes(data.items.reduce((s, i) => s + i.bytes, 0))}</strong><span>en archivos cifrados</span></div>
    </div>}
    {error && <p className="hmrn-msg" data-tone="bad" role="alert"><AlertCircle size={15}/>{error}</p>}
    <div className="hmrn-columns">
      <section className="hadm-card hmrn-list" aria-label="Envíos">
        <div className="hmrn-filters"><label className="hmrn-search"><Search size={15} aria-hidden="true"/><input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar por número de envío (D5-…)" aria-label="Buscar envío"/></label></div>
        {!data && loading && <p className="hadm-note"><LoaderCircle size={15} className="hmrn-spin"/> Cargando envíos…</p>}
        {data && !items.length && <div className="hmrn-empty"><IntakeIcon size={28} /><strong>{q ? 'Ningún envío coincide' : 'Sin envíos todavía'}</strong><span>{q ? 'Prueba con otro número.' : 'Aparecen aquí en cuanto alguien envía archivos desde la ventana de inicio de sesión.'}</span></div>}
        <ul className="hmrn-rows">{items.map(i => <li key={i.id}>
          <button type="button" className="hmrn-row hia-row" aria-current={i.id === selected || undefined} onClick={() => setSelected(i.id)} data-intake-admin="row">
            <Face name={i.avatar} id={`r-${i.id}`} />
            <span className="hmrn-row-main"><strong className="hmrn-mono">{i.id}</strong><small>{i.holderType === 'empresa' ? <Building2 size={12}/> : <UserRound size={12}/>} {i.holderType === 'empresa' ? 'Empresa' : 'Persona'} · {i.files} {i.files === 1 ? 'archivo' : 'archivos'} · {fmtBytes(i.bytes)}</small></span>
            <span className="hmrn-row-meta">{!i.seen && <span className="hmrn-badge" data-tone="new">Nuevo</span>}<small>{dateTime(i.receivedAt)}</small></span>
          </button>
        </li>)}</ul>
      </section>
      <div className="hmrn-side">{selected ? <Detail key={selected} id={selected} onChanged={markSeen}
        onDeleted={id => { setSelected(''); setData(d => d && { ...d, items: d.items.filter(i => i.id !== id) }); }} />
        : <section className="hadm-card hmrn-hint"><IntakeIcon size={26} /><span>Elige un envío para comprobar su firma, ver los datos descifrados y bajar sus archivos.</span></section>}</div>
    </div>
  </motion.section>;
}
