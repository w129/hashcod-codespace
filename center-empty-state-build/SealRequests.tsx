import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { merkleRoot, sha512File, sha512Text } from './seal-hash';
import FilePreview from './SealFilePreview';

// Self-service constancia requests.
//  - SealSelfRequest: an account (Hashcod Pro) picks its file(s) — hashed HERE, never uploaded — and the details;
//  - MyRequestsList: the account's own requests and their state;
//  - SealRequestsQueue: the admin queue (Emitir pre-fills the issuing form; Rechazar asks for a reason).
const ASSET_TYPES = { model: 'Modelo', weights: 'Pesos', dataset: 'Dataset', prompt: 'Prompt', prompt_pack: 'Paquete de prompts', agent: 'Agente', skill: 'Skill', code: 'Código', output: 'Output' };
const AI_USE = { none: 'Sin IA', assisted: 'Asistido por IA', generated: 'Generado con IA' };
const HOLDER = { persona_fisica: 'Persona física', persona_juridica: 'Persona jurídica' };
const FIELD_TEXT = { holderName: 'Indica tu nombre o razón social.', assetName: 'Indica el nombre de la obra.', version: 'Indica la versión.', declaration: 'Debes aceptar la declaración.',
  asset: 'Elige el archivo.', aiGenerator: 'Máximo 120 caracteres.', aiHuman: 'Máximo 500 caracteres.', aiFiles: 'Revisa la procedencia por archivo.' };
const MAX_FILES = 200;   // same limit as the server (constanciaRequestCreate)
const STATE_CLASS = { pending: 'pending', issued: 'delivered', rejected: 'failed' };
const size = n => (n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const when = s => new Date(s * 1000).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' });

async function call(path, options: Record<string, any> = {}) {
  const response = await fetch('/api/constancia' + path, { credentials: 'same-origin', cache: 'no-store', ...options,
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined }).catch(() => null);
  const data = response ? await response.json().catch(() => ({})) : {};
  return { status: response?.status || 0, data };
}

export function SealSelfRequest({ onCancel, onSent }) {
  const [form, setForm] = useState({ holderType: 'persona_fisica', holderName: '', assetName: '', assetType: 'output', version: '1', description: '', license: '',
    aiUse: 'generated', aiGenerator: '', aiHuman: '', aiPrompt: '', visibility: 'public', declaration: false });
  const [files, setFiles] = useState([]), [hashing, setHashing] = useState(null), [errors, setErrors] = useState<Record<string, any>>({}), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [aiFiles, setAiFiles] = useState<Record<string, any>>({}), [dragging, setDragging] = useState(false), [notice, setNotice] = useState('');
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const set = (key, value) => { setForm(f => ({ ...f, [key]: value })); setErrors(e => ({ ...e, [key]: undefined })); };
  const addFiles = async (list: FileList | null) => {
    const all = Array.from(list || []), room = Math.max(0, MAX_FILES - files.length), picked = all.slice(0, room);
    setNotice(all.length > room ? (room ? `Un lote admite hasta ${MAX_FILES} archivos: se añadieron ${room} de ${all.length}.` : `El lote ya tiene ${MAX_FILES} archivos, el máximo por solicitud.`) : '');
    if (!picked.length) return;
    const total = picked.reduce((a, f) => a + f.size, 0); let base = 0; const added = [];
    for (const file of picked) {
      const sha = await (sha512File as (file: File, onProgress?: (bytes: number) => void) => Promise<string>)(file, bytes => alive.current && setHashing({ done: base + bytes, total }));
      base += file.size; added.push({ path: file.webkitRelativePath || file.name, size: file.size, sha512: sha, file });
    }
    if (!alive.current) return;
    setHashing(null); setFiles(current => [...current.filter(f => !added.some(a => a.path === f.path)), ...added]); setErrors(e => ({ ...e, asset: undefined }));
    if (!form.assetName && added[0]) set('assetName', added[0].path.replace(/\.[^.]+$/, ''));
  };
  const root = files.length > 1 ? merkleRoot(files.map(f => ({ path: f.path, sha512: f.sha512 }))) : files[0]?.sha512 || '';

  const submit = async event => {
    event.preventDefault();
    const local: Record<string, string> = {};
    if (form.holderName.trim().length < 2) local.holderName = FIELD_TEXT.holderName;
    if (!form.assetName.trim()) local.assetName = FIELD_TEXT.assetName;
    if (!form.version.trim()) local.version = FIELD_TEXT.version;
    if (!form.declaration) local.declaration = FIELD_TEXT.declaration;
    if (!files.length) local.asset = FIELD_TEXT.asset;
    setErrors(local); if (Object.keys(local).length) return;
    const prompt = form.aiPrompt.replace(/\r\n?/g, '\n');
    const { aiGenerator, aiHuman, aiPrompt, ...fields } = form;
    // Batch of AI creations: provenance per file, only for files still in the batch and with something declared.
    const aiProvenanceFiles = form.aiUse === 'none' || files.length < 2 ? [] : files.map(f => {
      const entry = aiFiles[f.path] || {}, text = (entry.prompt || '').replace(/\r\n?/g, '\n');
      return { path: f.path, generator: (entry.generator || '').trim(), humanContribution: (entry.human || '').trim(), promptSha512: text ? sha512Text(text) : '' };
    }).filter(e => e.generator || e.humanContribution || e.promptSha512);
    const body = { ...fields, aiProvenance: form.aiUse === 'none' ? undefined : { generator: aiGenerator.trim(), humanContribution: aiHuman.trim(), promptSha512: prompt ? sha512Text(prompt) : '' },
      ...(aiProvenanceFiles.length ? { aiProvenanceFiles } : {}),
      ...(files.length > 1 ? { manifest: files.map(f => ({ path: f.path, sha512: f.sha512 })) } : { digest: files[0].sha512 }) };
    setBusy(true); setError('');
    const { status, data } = await call('/mine/requests', { method: 'POST', body: JSON.stringify(body) });
    if (!alive.current) return;
    setBusy(false);
    if (data.ok) { onSent(); return; }
    if (data.fields) setErrors(Object.fromEntries(Object.keys(data.fields).map(k => [k, FIELD_TEXT[k] || 'Revisa este campo.'])));
    setError(status === 403 ? (data.error || 'Esta función requiere Premium+.') : data.error || 'No se pudo enviar la solicitud.');
  };

  const field = (label, key, input, hint?) => <label className={`hst-field${['description'].includes(key) ? ' hst-field--wide' : ''}`}><span>{label}</span>{input}{hint && <small>{hint}</small>}{errors[key] && <em role="alert">{errors[key]}</em>}</label>;
  return <form className="hst-body hst-self" onSubmit={submit} noValidate>
    <p className="htk-muted">Envía tu obra para que el administrador emita su constancia. <b>Tu archivo no se sube</b>: su huella SHA-512 se calcula aquí y la constancia se emite sobre ella.</p>
    <fieldset className="hst-grid" disabled={busy || !!hashing}><legend>Archivo(s)</legend>
      <div className={`hst-drop hst-field--wide${dragging ? ' hst-drop--over' : ''}`} onDragOver={e => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
        onDrop={e => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); }}>
        <label><input type="file" multiple onChange={e => { addFiles(e.target.files); e.target.value = ''; }} />
          <strong>{files.length ? 'Añade más archivos al lote' : 'Elige o arrastra el archivo de tu obra'}</strong>
          <small>Un archivo, o un lote de hasta {MAX_FILES} (árbol Merkle) con procedencia de IA por archivo. La huella se calcula aquí: nada se sube.</small></label></div>
      {hashing && <p className="hst-field--wide htk-muted" role="status">Calculando huella… {size(hashing.done)} de {size(hashing.total)}</p>}
      {notice && <p className="hst-field--wide htk-notice htk-notice--warn" role="status">{notice}</p>}
      {errors.asset && <em className="hst-field--wide" role="alert">{errors.asset}</em>}
      {files.length > 1 && <p className="hst-batch hst-field--wide" role="status"><b>Lote de {files.length} archivos</b><span>{size(files.reduce((a, f) => a + f.size, 0))} en total · {MAX_FILES - files.length} más permitidos</span>
        <button type="button" className="htk-button" onClick={() => { setFiles([]); setAiFiles({}); setNotice(''); }}>Vaciar lote</button></p>}
      {files.length > 0 && <ul className="hst-files hst-field--wide">{files.map(f => <li key={f.path}><span>{f.path}</span><small>{size(f.size)}</small><code>{f.sha512.slice(0, 20)}…</code>
        <button type="button" aria-label={`Quitar ${f.path}`} onClick={() => setFiles(c => c.filter(x => x.path !== f.path))}>×</button></li>)}</ul>}
      {files.length > 0 && <div className="hst-previews hst-field--wide" aria-label="Vista previa del lote">{files.slice(0, 4).map(f => <FilePreview key={f.path} entry={f} />)}{files.length > 4 && <small className="htk-muted">+ {files.length - 4} archivo(s) más en la lista.</small>}</div>}
      {root && <p className="hst-root hst-field--wide"><b>{files.length > 1 ? 'Raíz Merkle (SHA-512)' : 'Huella SHA-512'}</b><code>{root}</code></p>}
    </fieldset>
    <fieldset className="hst-grid" disabled={busy}><legend>Obra y titular</legend>
      {field('Nombre de la obra *', 'assetName', <input maxLength={200} value={form.assetName} onChange={e => set('assetName', e.target.value)} />)}
      {field('Tipo', 'assetType', <select value={form.assetType} onChange={e => set('assetType', e.target.value)}>{Object.entries(ASSET_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>)}
      {field('Versión *', 'version', <input maxLength={60} value={form.version} onChange={e => set('version', e.target.value)} />)}
      {field('Licencia (opcional)', 'license', <input maxLength={80} value={form.license} onChange={e => set('license', e.target.value)} />)}
      {field('Tipo de titular', 'holderType', <select value={form.holderType} onChange={e => set('holderType', e.target.value)}>{Object.entries(HOLDER).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>)}
      {field('Nombre o razón social *', 'holderName', <input maxLength={200} autoComplete="name" value={form.holderName} onChange={e => set('holderName', e.target.value)} />)}
      {field('Descripción breve (opcional)', 'description', <textarea rows={2} maxLength={500} value={form.description} onChange={e => set('description', e.target.value)} />)}
    </fieldset>
    <fieldset className="hst-grid" disabled={busy}><legend>Uso de IA y visibilidad</legend>
      {field('Uso de IA', 'aiUse', <select value={form.aiUse} onChange={e => set('aiUse', e.target.value)}>{Object.entries(AI_USE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>)}
      {field('Visibilidad en la verificación', 'visibility', <select value={form.visibility} onChange={e => set('visibility', e.target.value)}><option value="public">Pública</option><option value="private">Privada</option></select>)}
      {form.aiUse !== 'none' && <>
        {field('Modelo o herramienta', 'aiGenerator', <input maxLength={120} value={form.aiGenerator} onChange={e => set('aiGenerator', e.target.value)} />)}
        {field('Tu aporte', 'aiHuman', <input maxLength={500} value={form.aiHuman} onChange={e => set('aiHuman', e.target.value)} />)}
        <label className="hst-field hst-field--wide"><span>Prompt (solo se guarda su huella)</span><textarea rows={2} value={form.aiPrompt} onChange={e => set('aiPrompt', e.target.value)} />
          <small>{form.aiPrompt ? `SHA-512 ${sha512Text(form.aiPrompt.replace(/\r\n?/g, '\n')).slice(0, 24)}…` : 'El texto no sale de tu equipo.'}</small></label>
        {files.length > 1 && <details className="hst-ai__files hst-field--wide" open={files.length <= 6}>
          <summary>Procedencia por archivo del lote <small>({files.filter(f => { const v = aiFiles[f.path] || {}; return v.generator || v.human || v.prompt; }).length} de {files.length} con datos · lo de arriba vale para el resto)</small></summary>
          {errors.aiFiles && <em role="alert">{errors.aiFiles}</em>}
          <ul>{files.map(f => {
            const entry = aiFiles[f.path] || {};
            const put = (key, value) => { setAiFiles(all => ({ ...all, [f.path]: { ...entry, [key]: value } })); setErrors(e => ({ ...e, aiFiles: undefined })); };
            return <li key={f.path}><b title={f.path}>{f.path}</b>
              <input aria-label={`Modelo o herramienta de ${f.path}`} maxLength={120} placeholder="Modelo o herramienta" value={entry.generator || ''} onChange={e => put('generator', e.target.value)} />
              <input aria-label={`Aporte humano en ${f.path}`} maxLength={500} placeholder="Tu aporte" value={entry.human || ''} onChange={e => put('human', e.target.value)} />
              <textarea aria-label={`Prompt de ${f.path}`} rows={1} placeholder="Prompt (solo se guarda su huella)" value={entry.prompt || ''} onChange={e => put('prompt', e.target.value)} /></li>;
          })}</ul>
        </details>}
      </>}
      <label className="hst-check hst-field--wide"><input type="checkbox" checked={form.declaration} onChange={e => set('declaration', e.target.checked)} />
        <span><b>Declaro que soy el autor o titular legítimo</b> de esta obra y que la información es veraz.</span></label>
      {errors.declaration && <em className="hst-field--wide" role="alert">{errors.declaration}</em>}
    </fieldset>
    {error && <p className="htk-notice htk-notice--warn" role="alert">{error}</p>}
    <div className="hst-actions"><button type="button" className="htk-button" onClick={onCancel} disabled={busy}>Cancelar</button>
      <button type="submit" className="htk-button htk-button--primary" disabled={busy || !!hashing}>{busy ? 'Enviando…' : 'Enviar solicitud'}</button></div>
  </form>;
}

// «Novedades»: requests issued or rejected since the account last marked them as seen (kept on the server, so it
// follows the account across devices). Pattern adapted from Watermelon UI's animated alerts popover and bouncing
// notification dot (MIT): unread dot, status icon per item, «mark as seen» that animates the stack away.
export function RequestUpdates({ tick = 0 }) {
  const [items, setItems] = useState([]), [saving, setSaving] = useState(false), [error, setError] = useState('');
  const reduce = useReducedMotion();
  const announce = n => window.dispatchEvent(new CustomEvent('hashcod:seal-unseen', { detail: n }));   // keeps the seal button's dot in sync
  useEffect(() => { let live = true; call('/mine/requests').then(({ data }) => { if (live && data.ok) { const fresh = data.requests.filter(r => r.isNew); setItems(fresh); announce(fresh.length); } }); return () => { live = false; }; }, [tick]);
  const markSeen = async () => {
    setSaving(true); setError('');
    const { data } = await call('/mine/requests/seen', { method: 'POST', body: '{}' });
    setSaving(false);
    if (data.ok) { setItems([]); announce(0); } else setError('No se pudo guardar. Inténtalo de nuevo.');
  };
  const issued = items.filter(r => r.status === 'issued').length;
  return <AnimatePresence initial={false}>{items.length > 0 && <motion.section key="updates" className="hst-updates" role="region" aria-label="Novedades de tus solicitudes"
    initial={reduce ? false : { opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={reduce ? { opacity: 0 } : { opacity: 0, y: -6, transition: { duration: .18 } }} transition={{ duration: .24, ease: [0.2, 0.8, 0.2, 1] }}>
    <header><span className="hst-updates-bell" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg><i /></span>
      <div><b>Novedades de tus solicitudes</b><small>{items.length === 1 ? 'Un cambio' : `${items.length} cambios`} desde tu última visita{issued ? ` · ${issued === 1 ? 'una constancia emitida' : `${issued} constancias emitidas`}` : ''}</small></div>
      <button type="button" className="htk-button" onClick={markSeen} disabled={saving}>{saving ? 'Guardando…' : 'Marcar como visto'}</button></header>
    <ul>{items.map((r, i) => <motion.li key={r.id} className={`hst-update hst-update--${r.status}`} initial={reduce ? false : { opacity: 0, x: -4 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: reduce ? 0 : Math.min(i, 6) * .04 }}>
      <span className="hst-update-icon" aria-hidden="true">{r.status === 'issued'
        ? <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m3.5 8.5 3 3 6-7" /></svg>
        : <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="m4.5 4.5 7 7M11.5 4.5l-7 7" /></svg>}</span>
      <div><b>{r.assetName} · v{r.version}{r.files > 1 ? ` · ${r.files} archivos` : ''}</b>
        <small>{r.status === 'issued' ? `Emitida como ${r.number}` : 'Rechazada'} · {when(r.updatedAt)}</small>
        {r.status === 'rejected' && <p>{r.reason ? `Motivo: ${r.reason}` : 'Sin motivo indicado.'} Puedes corregirla y enviar una nueva solicitud.</p>}</div>
      {r.status === 'issued' && r.number && <a className="htk-button htk-button--primary" href={`/verify/${r.number}`} target="_blank" rel="noopener noreferrer">Ver constancia</a>}
    </motion.li>)}</ul>
    {error && <p className="htk-error" role="alert">{error}</p>}
  </motion.section>}</AnimatePresence>;
}

export function MyRequestsList({ tick = 0 }) {
  const [rows, setRows] = useState(null);
  useEffect(() => { let live = true; call('/mine/requests').then(({ data }) => { if (live) setRows(data.ok ? data.requests : []); }); return () => { live = false; }; }, [tick]);
  if (!rows || rows.length === 0) return null;
  return <section className="hst-myreq" aria-label="Mis solicitudes de constancia"><h3>Mis solicitudes</h3><ul>
    {rows.map(r => <li key={r.id}><div><b>{r.assetName}</b> · v{r.version}{r.files > 1 ? ` · ${r.files} archivos` : ''}<small>{when(r.createdAt)}</small></div>
      <span className={`hst-badge hst-badge--${STATE_CLASS[r.status] || 'pending'}`}>{r.statusLabel}</span>
      {r.status === 'issued' && r.number && <a href={`/verify/${r.number}`} target="_blank" rel="noopener noreferrer">{r.number} · Verificar</a>}
      {r.status === 'rejected' && r.reason && <small className="hst-myreq-reason">Motivo: {r.reason}</small>}</li>)}
  </ul></section>;
}

export function SealRequestsQueue({ onIssue }) {
  const [rows, setRows] = useState(null), [rejecting, setRejecting] = useState({ id: '', reason: '' }), [error, setError] = useState('');
  const load = useCallback(async () => { const { status, data } = await call('/requests'); setRows(data.ok ? data.requests : []); if (!data.ok) setError(status === 403 ? 'Tu sesión de administrador terminó.' : 'No se pudo cargar la cola.'); }, []);
  useEffect(() => { load(); }, [load]);
  const reject = async event => {
    event.preventDefault();
    const { data } = await call('/requests', { method: 'POST', body: JSON.stringify({ action: 'reject', id: rejecting.id, reason: rejecting.reason }) });
    if (!data.ok) { setError(data.error || 'No se pudo rechazar.'); return; }
    setRejecting({ id: '', reason: '' }); setError(''); load();
  };
  if (rows === null) return <div className="hst-body"><p className="htk-muted" role="status">Cargando solicitudes…</p></div>;
  const pending = rows.filter(r => r.status === 'pending').length;
  return <div className="hst-body hst-queue">
    <p className="htk-muted">Solicitudes enviadas por las cuentas desde «Mis constancias». <b>Emitir</b> rellena el formulario; la constancia se emite sobre la huella que envió la cuenta. {pending} pendiente{pending === 1 ? '' : 's'}.</p>
    {error && <p className="htk-notice htk-notice--warn" role="alert">{error}</p>}
    {rows.length === 0 ? <p className="htk-muted hst-empty">Aún no hay solicitudes de las cuentas.</p> : <ul className="hst-list">
      {rows.map(r => <li key={r.id} data-request-id={r.id}>
        <div><b>{r.assetName}</b> · v{r.version} <span className={`hst-badge hst-badge--${STATE_CLASS[r.status] || 'pending'}`}>{r.statusLabel}</span><br />
          <small>{r.ownerEmail} · {when(r.createdAt)} · {r.files > 1 ? `${r.files} archivos (Merkle)` : 'un archivo'} · IA: {AI_USE[r.payload?.aiUse] || '—'}</small>
          {r.number && <small> · <a href={`/verify/${r.number}`} target="_blank" rel="noopener noreferrer">{r.number}</a></small>}
          {r.reason && <small> · Motivo: {r.reason}</small>}
          {rejecting.id === r.id && <form className="hst-assign" onSubmit={reject} noValidate><input autoFocus aria-label="Motivo del rechazo" placeholder="Motivo (lo verá la cuenta)" maxLength={300} value={rejecting.reason} onChange={e => setRejecting(x => ({ ...x, reason: e.target.value }))} />
            <button type="submit" className="htk-button htk-button--primary" disabled={rejecting.reason.trim().length < 3}>Rechazar</button><button type="button" className="htk-button" onClick={() => setRejecting({ id: '', reason: '' })}>Cancelar</button></form>}</div>
        {r.status === 'pending' && <div className="hst-actions"><button type="button" className="htk-button htk-button--primary" onClick={() => onIssue(r)}>Emitir</button>
          <button type="button" className="htk-button" onClick={() => setRejecting({ id: r.id, reason: '' })}>Rechazar</button></div>}
      </li>)}
    </ul>}
  </div>;
}
