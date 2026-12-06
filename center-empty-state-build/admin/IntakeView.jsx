import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { AlertCircle, Building2, CheckCircle2, Download, FileSearch, FileText, KeyRound, LoaderCircle, Lock, RefreshCw, Search, ShieldAlert, ShieldCheck, Trash2, Upload, UserRound } from 'lucide-react';
import { faceSvg } from '../notionist-face.js';
import IntakeIcon from '../IntakeIcon';
import { newAdminKey, openFile, openPersonal, parseAdminKey, saveBlob } from '../intake-crypto.js';
import { fetchWithActionProof } from './adminPasskey';
import './mrn-admin.css';
import './intake-admin.css';

// Admin › Negocio › Entregas firmadas (D5), v2 (docs/SIGNED_INTAKE.md). La gente cifra en su navegador (IntakeWindow.jsx) para la
// llave de entregas del administrador. Esa llave se crea AQUÍ, en este navegador (ML-KEM-1024, @noble/post-quantum), se guarda en un
// archivo y el servidor solo recibe la pública. Para leer un envío se carga el archivo: la llave privada vive solo en la memoria de
// esta pestaña y los datos y archivos se descifran aquí. El servidor comprueba la firma Dilithium-5 (ML-DSA-87) y entrega lo cifrado.
// Lista + detalle con las tarjetas de MrnView (bloques maestro-detalle de Watermelon UI, adaptados); avisos según Beautiful UI.
const ENDPOINT = '/api/admin/intake';
const dateTime = iso => new Date(iso).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' });
const fmtBytes = n => (n >= 1048576 ? `${(n / 1048576).toFixed(1).replace('.', ',')} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);
const short = (hex, n = 16) => `${String(hex || '').slice(0, n)}…`;
const CHECKS = { signature: 'Firma ML-DSA-87', manifest: 'Manifiesto firmado', publicKey: 'Clave pública', personal: 'Datos cifrados', kem: 'Encapsulado ML-KEM-1024' };
let heldKey = null;   // la llave privada cargada: solo en la memoria de esta pestaña, nunca en almacenamiento ni en el servidor

async function json(response) {
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) throw new Error(data?.error || `Error ${response.status}`);
  return data;
}

function Face({ name, id }) {
  const html = useMemo(() => faceSvg(name, `ia-${id}`), [name, id]);
  return <span className="hia-face" aria-hidden="true" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** La llave de entregas: crearla (y registrar la pública), cargarla desde su archivo o quitarla de la memoria. */
function KeyPanel({ adminKey, serverKemKey, held, onHeld, onRegistered }) {
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [made, setMade] = useState(null), [confirmNew, setConfirmNew] = useState(false);
  const picker = useRef(null);
  const registered = adminKey?.fingerprint || '';
  const mismatch = held && registered && held.fingerprint !== registered;

  async function create() {
    setBusy('create'); setError('');
    try {
      const k = newAdminKey();
      saveBlob(new TextEncoder().encode(JSON.stringify(k, null, 2)), `llave-entregas-${k.fingerprint.slice(0, 12)}.json`, 'application/json');
      const out = await json(await fetchWithActionProof(`${ENDPOINT}/key`, { publicKey: k.publicKey }, 'intake-key', k.fingerprint));
      onHeld(parseAdminKey(JSON.stringify(k)));
      setMade({ fingerprint: out.fingerprint, migrated: out.migrated || 0 }); setConfirmNew(false);
      onRegistered();
    } catch (e) { setError(e.message); }
    setBusy('');
  }
  async function load(file) {
    if (!file) return;
    setBusy('load'); setError('');
    try {
      if (file.size > 32768) throw new Error('El archivo es demasiado grande para ser una llave.');
      onHeld(parseAdminKey(await file.text()));
    } catch (e) { setError(e.message); }
    setBusy('');
  }

  return <section className="hadm-card hia-key" aria-label="Llave de entregas" data-intake-admin="key" data-state={held ? (mismatch ? 'mismatch' : 'held') : registered ? 'locked' : 'none'}>
    <span className="hia-key-icon" aria-hidden="true">{held && !mismatch ? <KeyRound size={20}/> : <Lock size={20}/>}</span>
    <div className="hia-key-main">
      <strong>{!registered ? 'Crea tu llave de entregas' : held ? (mismatch ? 'La llave cargada no es la registrada' : 'Llave cargada en esta pestaña') : 'Carga tu llave para leer los envíos'}</strong>
      <span className="hadm-note">{!registered
        ? 'Hasta que la crees, el buzón está cerrado. Se crea en este navegador y se descarga como archivo: el servidor solo recibe la llave pública. Sin ese archivo nadie puede abrir los envíos, tampoco la plataforma.'
        : held ? (mismatch ? 'Los envíos nuevos se cifran para la llave registrada. Con esta solo abrirás los que se cifraron para ella.' : 'La llave privada está solo en la memoria de esta pestaña. Al cerrarla o recargar, hay que volver a cargarla.')
        : 'Los datos y archivos llegan cifrados para tu llave. Elige el archivo .json que guardaste al crearla; se descifra aquí, no en el servidor.'}</span>
      {registered && <span className="hia-key-fp">Registrada · ML-KEM-1024 · SHA3-256 <span className="hmrn-mono" title={registered} data-intake-admin="key-fp">{short(registered, 24)}</span></span>}
      {held && mismatch && <span className="hia-key-fp">Cargada · SHA3-256 <span className="hmrn-mono" title={held.fingerprint}>{short(held.fingerprint, 24)}</span></span>}
      {made && <p className="hmrn-msg" data-tone="ok" role="status"><CheckCircle2 size={15}/>Llave registrada y descargada. Guarda el archivo en un lugar seguro y fuera de este equipo.{made.migrated ? ` ${made.migrated} ${made.migrated === 1 ? 'envío antiguo pasó' : 'envíos antiguos pasaron'} a tu llave.` : ''}</p>}
      {serverKemKey && registered && <p className="hmrn-msg" data-tone="warn" role="status"><ShieldAlert size={15}/>El servidor aún guarda la llave privada de la versión anterior porque quedan envíos antiguos que no se pudieron pasar a tu llave. Revísalos y bórralos.</p>}
      {confirmNew && <p className="hmrn-msg" data-tone="warn" role="alert"><AlertCircle size={15}/>Una llave nueva reemplaza la registrada para los envíos que lleguen desde ahora. Los envíos ya guardados siguen necesitando el archivo de la llave anterior.</p>}
      {error && <p className="hmrn-msg" data-tone="bad" role="alert"><AlertCircle size={15}/>{error}</p>}
    </div>
    <div className="hia-key-actions">
      {registered && <button type="button" className="hadm-btn" onClick={() => picker.current?.click()} disabled={!!busy} data-intake-admin="key-load">
        {busy === 'load' ? <LoaderCircle size={15} className="hmrn-spin"/> : <Upload size={15}/>} {held ? 'Cargar otra' : 'Cargar llave'}</button>}
      {held && <button type="button" className="hadm-btn" onClick={() => onHeld(null)} disabled={!!busy} data-intake-admin="key-forget">Quitar de la memoria</button>}
      {!registered || confirmNew
        ? <button type="button" className="hadm-btn hia-primary" onClick={create} disabled={!!busy} data-intake-admin="key-create">{busy === 'create' ? <LoaderCircle size={15} className="hmrn-spin"/> : <KeyRound size={15}/>} {confirmNew ? 'Sí, crear otra llave' : 'Crear llave de entregas'}</button>
        : <button type="button" className="hadm-btn" onClick={() => setConfirmNew(true)} disabled={!!busy}>Crear otra llave…</button>}
      {confirmNew && <button type="button" className="hadm-btn" onClick={() => setConfirmNew(false)} disabled={!!busy}>Cancelar</button>}
      <input ref={picker} type="file" accept="application/json,.json" hidden onChange={e => { load(e.target.files?.[0]); e.target.value = ''; }} data-intake-admin="key-picker" />
    </div>
  </section>;
}

function FileComparison({ files, unavailable, readOriginal }) {
  const picker = useRef(null);
  const [selected, setSelected] = useState('');
  const [result, setResult] = useState(null);
  const reference = files.find(({ file }) => String(file.n) === selected) || files[0];
  const checking = result?.kind === 'checking';

  async function compare(candidate) {
    if (!candidate || !reference || checking) return;
    setResult({ kind: 'checking' });
    try {
      const original = await readOriginal(reference.file, reference.meta);
      const sameSize = candidate.size === original.length;
      const bytes = sameSize ? new Uint8Array(await candidate.arrayBuffer()) : null;
      const matches = bytes !== null && original.every((byte, i) => byte === bytes[i]);
      setResult({ kind: matches ? 'match' : 'different', name: candidate.name });
    } catch (e) {
      setResult({ kind: 'error', message: e.message || 'No se pudo comprobar el archivo.' });
    }
  }

  return <section className="hia-compare" aria-label="Comparar con el original" data-intake-admin="compare">
    <h3><FileSearch size={16} aria-hidden="true"/> Comparar con el original</h3>
    {!reference ? <p className="hadm-note">{unavailable}</p> : <>
      <p className="hadm-note">Elige una copia para comprobar si su contenido coincide byte por byte. La copia permanece en este navegador.</p>
      {files.length > 1 && <label className="hia-compare-reference">Archivo de la entrega
        <select value={String(reference.file.n)} disabled={checking} data-intake-admin="compare-reference"
          onChange={e => { setSelected(e.target.value); setResult(null); }}>
          {files.map(({ file, meta }) => <option key={file.n} value={file.n}>{file.n + 1}. {meta.name || 'Archivo sin nombre'}</option>)}
        </select>
      </label>}
      <button type="button" className="hadm-btn" disabled={checking} onClick={() => picker.current?.click()} data-intake-admin="compare-pick">
        {checking ? <LoaderCircle size={15} className="hmrn-spin" aria-hidden="true"/> : <FileSearch size={15} aria-hidden="true"/>}
        {checking ? 'Comparando…' : 'Elegir archivo para comparar'}
      </button>
      <input ref={picker} type="file" hidden disabled={checking} data-intake-admin="compare-picker"
        onChange={e => { const candidate = e.target.files[0]; e.target.value = ''; void compare(candidate); }} />
      {result && result.kind !== 'checking' && <p className="hmrn-msg" role="status" data-intake-admin="compare-result"
        data-result={result.kind} data-tone={result.kind === 'match' ? 'ok' : result.kind === 'different' ? 'warn' : 'bad'}>
        {result.kind === 'match' ? <CheckCircle2 size={15} aria-hidden="true"/> : <AlertCircle size={15} aria-hidden="true"/>}
        {result.kind === 'error' ? result.message : <span><strong>{result.kind === 'match' ? 'Coincide con el original' : 'El contenido es diferente'}</strong> · {result.name}</span>}
      </p>}
    </>}
  </section>;
}

function Detail({ id, held, onChanged, onDeleted, onOpened }) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [confirm, setConfirm] = useState(false);
  const [plain, setPlain] = useState(null), [plainError, setPlainError] = useState(''), [fileState, setFileState] = useState({});
  useEffect(() => {
    const c = new AbortController();
    setData(null); setError(''); setConfirm(false);
    fetch(`${ENDPOINT}/open?id=${encodeURIComponent(id)}`, { credentials: 'same-origin', cache: 'no-store', signal: c.signal }).then(json)
      .then(d => { setData(d); onChanged(id); }).catch(e => { if (!c.signal.aborted) setError(e.message); });
    return () => c.abort();
  }, [id]);   // eslint-disable-line react-hooks/exhaustive-deps

  const m = data?.manifest, v2 = m?.v === 2, recipient = m?.encryption?.recipientKeySha3;
  const canOpen = !!(data && v2 && held && held.fingerprint === recipient);
  useEffect(() => {
    let live = true;
    setPlain(null); setPlainError('');
    if (!canOpen) return;
    openPersonal(held.secretKey, { eid: m.eid, kemCiphertext: data.kemCiphertext, nonce: m.personal.nonce, ct: data.personal })
      .then(r => { if (!live) return; setPlain(r); onOpened(id, r.personal); })
      .catch(e => live && setPlainError(e.message));
    return () => { live = false; };
  }, [canOpen, data, held]);   // eslint-disable-line react-hooks/exhaustive-deps

  async function remove() {
    setBusy(true); setError('');
    try { await json(await fetchWithActionProof(`${ENDPOINT}/delete`, { id }, 'intake-delete', id)); onDeleted(id); }
    catch (e) { setError(e.message); setBusy(false); }
  }
  async function readOriginal(f, meta) {
    const r = await fetch(`${ENDPOINT}/file?id=${encodeURIComponent(id)}&n=${f.n}`, { credentials: 'same-origin', cache: 'no-store' });
    if (!r.ok) throw new Error((await r.json().catch(() => null))?.error || `Error ${r.status}`);
    return openFile(plain.key, m.eid, f.n, f.nonce, new Uint8Array(await r.arrayBuffer()), meta.sha512);
  }
  async function getFile(f, meta) {
    setFileState(s => ({ ...s, [f.n]: { busy: true } }));
    try {
      const bytes = await readOriginal(f, meta);
      saveBlob(bytes, meta.name || `archivo-${f.n + 1}`, meta.type || 'application/octet-stream');
      setFileState(s => ({ ...s, [f.n]: { done: true } }));
    } catch (e) { setFileState(s => ({ ...s, [f.n]: { error: e.message } })); }
  }
  function saveReceipt() { saveBlob(new TextEncoder().encode(JSON.stringify(data.receipt, null, 2)), `recibo-${id}.json`, 'application/json'); }

  if (error && !data) return <section className="hadm-card"><p className="hmrn-msg" data-tone="bad" role="alert"><AlertCircle size={15}/>{error}</p></section>;
  if (!data) return <section className="hadm-card"><p className="hadm-note"><LoaderCircle size={15} className="hmrn-spin"/> Comprobando la firma…</p></section>;
  const p = plain?.personal || {}, ok = data.verify.ok, empresa = p.holderType === 'empresa';
  const title = plain ? (empresa ? p.company : p.name) : 'Datos cifrados';
  const comparable = ok && canOpen && plain
    ? m.files.filter(f => data.verify.checks[`file${f.n}`] === true).map(file => ({ file, meta: p.files?.[file.n] || {} }))
    : [];
  const compareUnavailable = !ok ? 'La firma o las huellas del envío no permiten usarlo como referencia.'
    : !v2 ? 'Esta entrega usa una versión de cifrado anterior.'
    : !canOpen ? 'Carga la llave de esta entrega para comparar un archivo.'
    : plainError ? 'No se pudo abrir la referencia de esta entrega.'
    : plain ? 'Esta entrega no tiene archivos verificados disponibles.' : 'Abriendo la entrega…';
  return <section className="hadm-card hia-detail" aria-label="Detalle del envío" data-intake-admin="detail">
    <header className="hia-detail-head">
      <Face name={m.avatar} id={`d-${id}`} />
      <div><h2 data-intake-admin="title">{title}</h2><small className="hmrn-mono">{id} · {dateTime(m.receivedAt)}</small></div>
      <span className="hmrn-badge" data-tone={ok ? 'ok' : 'bad'} data-intake-admin="verify">{ok ? 'Firma válida' : 'No cuadra'}</span>
    </header>
    <p className="hmrn-msg" data-tone={ok ? 'ok' : 'bad'} role="status">{ok ? <ShieldCheck size={15}/> : <ShieldAlert size={15}/>}
      {ok ? 'La firma Dilithium-5 y todas las huellas cuadran: el envío no cambió desde que llegó.' : 'Algo guardado no cuadra con la firma. No te fíes de este envío; los archivos alterados no se entregan.'}</p>

    {!v2 ? <p className="hmrn-msg" data-tone="warn" role="status"><AlertCircle size={15}/>Envío de la versión anterior, cifrado por el servidor, que no se pudo pasar a tu llave. No se abre aquí.</p>
      : !held ? <p className="hmrn-msg hia-locked" role="status" data-intake-admin="locked"><Lock size={15}/>Carga tu llave de entregas (arriba) para descifrar los datos y los archivos en este navegador.</p>
      : held.fingerprint !== recipient ? <p className="hmrn-msg" data-tone="warn" role="status"><AlertCircle size={15}/><span>Este envío se cifró para otra llave (SHA3-256 <span className="hmrn-mono">{short(recipient)}</span>). Carga ese archivo para abrirlo.</span></p>
      : plainError ? <p className="hmrn-msg" data-tone="bad" role="alert"><AlertCircle size={15}/>{plainError}</p>
      : !plain ? <p className="hadm-note"><LoaderCircle size={15} className="hmrn-spin"/> Descifrando en este navegador…</p>
      : <>
        <dl className="hmrn-facts" data-intake-admin="personal">
          {empresa && <div><dt>Razón social</dt><dd>{p.company}</dd></div>}
          {empresa && <div><dt>RNC</dt><dd className="hmrn-mono">{p.rnc}</dd></div>}
          <div><dt>{empresa ? 'Quien envía' : 'Nombre'}</dt><dd>{p.name}</dd></div>
          <div><dt>Teléfono</dt><dd className="hmrn-mono">{p.phone}</dd></div>
          <div><dt>Cédula</dt><dd className="hmrn-mono">{p.cedula}</dd></div>
          <div><dt>Tipo</dt><dd>{empresa ? 'Empresa' : 'Persona'}</dd></div>
        </dl>
        {p.message && <blockquote className="hia-message">{p.message}</blockquote>}
      </>}

    <ul className="hia-files" aria-label="Archivos">{m.files.map(f => {
      const meta = p.files?.[f.n] || {}, good = data.verify.checks[`file${f.n}`] !== false, st = fileState[f.n] || {};
      return <li key={f.n} data-intake-admin="file">
        <FileText size={16} aria-hidden="true"/>
        <span className="hia-file-main"><strong>{meta.name || `Archivo ${f.n + 1} (cifrado)`}</strong>
          <small>{meta.size !== undefined ? `${fmtBytes(meta.size)} · SHA-512 ` : `${fmtBytes(f.ctSize ?? f.size ?? 0)} cifrado`}{meta.sha512 && <span className="hmrn-mono" title={meta.sha512}>{meta.sha512.slice(0, 16)}…</span>}</small>
          {st.error && <small className="hia-file-bad" role="alert">{st.error}</small>}</span>
        {!good ? <span className="hmrn-badge" data-tone="bad">Alterado</span>
          : plain ? <button type="button" className="hadm-btn" onClick={() => getFile(f, meta)} disabled={st.busy} data-intake-admin="file-get">
            {st.busy ? <LoaderCircle size={15} className="hmrn-spin"/> : st.done ? <CheckCircle2 size={15}/> : <Download size={15}/>} {st.done ? 'Bajado' : 'Descifrar y bajar'}</button>
          : <span className="hmrn-badge"><Lock size={12}/> Cifrado</span>}
      </li>; })}</ul>

    <FileComparison key={comparable.length > 0 ? 'available' : 'unavailable'}
      files={comparable} unavailable={compareUnavailable} readOriginal={readOriginal} />
    <details className="hia-checks"><summary>Comprobaciones y cifrado</summary>
      <ul>{Object.entries(data.verify.checks).map(([k, v]) => <li key={k} data-tone={v ? 'ok' : 'bad'}>{v ? <CheckCircle2 size={14}/> : <AlertCircle size={14}/>}{CHECKS[k] || `Archivo ${Number(k.slice(4)) + 1}`}</li>)}</ul>
      <p className="hadm-note">{m.encryption.kem} → {m.encryption.kdf} → {m.encryption.aead}, {m.encryption.by === 'server-migration' ? 'pasado a tu llave desde la versión anterior' : 'cifrado en el navegador de quien envió'}. Para la llave SHA3-256 <span className="hmrn-mono">{short(recipient, 24)}</span>. Firma {m.signature.algorithm} ({m.signature.name}), clave pública SHA3-256 <span className="hmrn-mono">{m.signature.publicKeySha3.slice(0, 24)}…</span></p>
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
  const [held, setHeldState] = useState(heldKey), [who, setWho] = useState({});   // who: id → { holderType, label } tras descifrar
  const setHeld = k => { heldKey = k; setHeldState(k); if (!k) setWho({}); };
  useEffect(() => {
    const c = new AbortController();
    setLoading(true); setError('');
    fetch(ENDPOINT, { credentials: 'same-origin', cache: 'no-store', signal: c.signal }).then(json).then(setData)
      .catch(e => { if (!c.signal.aborted) setError(e.message); }).finally(() => { if (!c.signal.aborted) setLoading(false); });
    return () => c.abort();
  }, [refresh]);
  const needle = q.trim().toLowerCase();
  const items = (data?.items || []).filter(i => !needle || i.id.toLowerCase().includes(needle) || (who[i.id]?.label || '').toLowerCase().includes(needle));
  const markSeen = id => setData(d => d && { ...d, items: d.items.map(i => i.id === id ? { ...i, seen: true } : i) });
  const opened = (id, p) => setWho(w => ({ ...w, [id]: { holderType: p.holderType, label: p.holderType === 'empresa' ? p.company : p.name } }));

  return <motion.section initial={reduced ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .2 }} className="hadm-grid hmrn hia" aria-label="Entregas firmadas" data-intake-admin="view">
    <header className="hadm-card hmrn-head">
      <div className="hmrn-head-icon hia-head-icon"><IntakeIcon size={24} /></div>
      <div><span className="hmrn-eyebrow">HASHCOD / ADMIN</span><h1>Entregas firmadas (D5)</h1>
        <p className="hadm-note">Lo que envían desde «Inicia sesión», sin cuenta. El navegador de quien envía cifra datos y archivos con ML-KEM-1024 + AES-256-GCM para tu llave; el servidor firma lo cifrado con Dilithium-5 (ML-DSA-87) y no puede leerlo. Se descifra aquí, con tu llave.</p></div>
      <button type="button" className="hadm-btn" onClick={() => setRefresh(n => n + 1)} disabled={loading}><RefreshCw size={15} className={loading ? 'hmrn-spin' : undefined}/> Actualizar</button>
    </header>
    {data && <KeyPanel adminKey={data.adminKey} serverKemKey={data.serverKemKey} held={held} onHeld={setHeld} onRegistered={() => setRefresh(n => n + 1)} />}
    {data && <div className="hmrn-stats">
      <div><strong>{data.items.length}</strong><span>envíos guardados</span></div>
      <div><strong>{data.items.filter(i => !i.seen).length}</strong><span>sin abrir</span></div>
      <div><strong>{fmtBytes(data.items.reduce((s, i) => s + i.bytes, 0))}</strong><span>en archivos cifrados</span></div>
    </div>}
    {error && <p className="hmrn-msg" data-tone="bad" role="alert"><AlertCircle size={15}/>{error}</p>}
    <div className="hmrn-columns">
      <section className="hadm-card hmrn-list" aria-label="Envíos">
        <div className="hmrn-filters"><label className="hmrn-search"><Search size={15} aria-hidden="true"/><input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar por envío (D5-…) o por nombre ya abierto" aria-label="Buscar envío"/></label></div>
        {!data && loading && <p className="hadm-note"><LoaderCircle size={15} className="hmrn-spin"/> Cargando envíos…</p>}
        {data && !items.length && <div className="hmrn-empty"><IntakeIcon size={28} /><strong>{q ? 'Ningún envío coincide' : 'Sin envíos todavía'}</strong><span>{q ? 'Prueba con otro número o nombre.' : data.adminKey ? 'Aparecen aquí en cuanto alguien envía archivos desde la ventana de inicio de sesión.' : 'Crea tu llave de entregas para abrir el buzón.'}</span></div>}
        <ul className="hmrn-rows">{items.map(i => { const w = who[i.id]; return <li key={i.id}>
          <button type="button" className="hmrn-row hia-row" aria-current={i.id === selected || undefined} onClick={() => setSelected(i.id)} data-intake-admin="row">
            <Face name={i.avatar} id={`r-${i.id}`} />
            <span className="hmrn-row-main"><strong className={w ? undefined : 'hmrn-mono'}>{w ? w.label : i.id}</strong>
              <small>{w ? (w.holderType === 'empresa' ? <Building2 size={12}/> : <UserRound size={12}/>) : <Lock size={12}/>} {w ? `${w.holderType === 'empresa' ? 'Empresa' : 'Persona'} · ` : ''}{i.files} {i.files === 1 ? 'archivo' : 'archivos'} · {fmtBytes(i.bytes)}</small></span>
            <span className="hmrn-row-meta">{!i.seen && <span className="hmrn-badge" data-tone="new">Nuevo</span>}<small>{dateTime(i.receivedAt)}</small></span>
          </button>
        </li>; })}</ul>
      </section>
      <div className="hmrn-side">{selected ? <Detail key={selected} id={selected} held={held} onChanged={markSeen} onOpened={opened}
        onDeleted={id => { setSelected(''); setData(d => d && { ...d, items: d.items.filter(i => i.id !== id) }); }} />
        : <section className="hadm-card hmrn-hint"><IntakeIcon size={26} /><span>Elige un envío para comprobar su firma y, con tu llave cargada, ver los datos y bajar los archivos.</span></section>}</div>
    </div>
  </motion.section>;
}
