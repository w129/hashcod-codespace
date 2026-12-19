import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FACE_NAMES, faceSvg } from './notionist-face.js';
import IntakeIcon from './IntakeIcon';
import { sealEnvelope, sha512Hex } from './intake-crypto.js';
import './intake-window.css';

// «Entrega firmada» v2 (docs/SIGNED_INTAKE.md): se abre desde «Inicia sesión», antes de tener cuenta. Archivos y datos para el administrador:
// ESTE navegador los cifra (intake-crypto.js: ML-KEM-1024 con la llave pública del administrador + AES-256-GCM) antes de mandarlos. El
// servidor (signed-intake-lib.php) solo recibe lo cifrado, lo firma con Dilithium-5 / ML-DSA-87 y devuelve el recibo firmado.
// Cabecera: el logotipo de Hashcod Codespace y la gota de OpencriptG con las proporciones de la portada (components/entry-brand-hero.css).
// Patrones de la zona de archivos y de la lista adaptados de Watermelon UI (MIT) y Beautiful UI, con los tokens .hin de aquí.

const LIMITS = { files: 8, file: 10 * 1024 * 1024, total: 25 * 1024 * 1024 };
const EMPTY = { holderType: 'persona', avatar: 'original', name: '', phone: '', cedula: '', company: '', rnc: '', message: '' };

const fmtBytes = n => (n >= 1048576 ? `${(n / 1048576).toFixed(1).replace('.', ',')} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);
const short = (hex, n = 16) => `${String(hex).slice(0, n)}…`;

// Cara Notionists en línea, apta para CSP estricto y con su máscara propia (notionist-face.js).
function Face({ name, uid }) {
  const html = useMemo(() => faceSvg(name, `in-${uid}-${name}`), [name, uid]);
  return <span className="hin-face-art" aria-hidden="true" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** El formulario: 'persona' pide nombre, teléfono y cédula; 'empresa' además razón social y RNC. Devuelve { campo: mensaje }. */
function check(f, files) {
  const e: Record<string, string> = {};
  if (f.name.trim().length < 2) e.name = 'Escribe tu nombre completo.';
  const d = f.phone.replace(/\D/g, '');
  if (!/^\+?[0-9 ().-]{7,32}$/.test(f.phone.trim()) || d.length < 7 || d.length > 15) e.phone = 'Escribe un teléfono válido, con código de país si es posible.';
  const c = f.cedula.replace(/\D/g, '');
  if (c.length !== 11 || !cedulaOk(c)) e.cedula = 'Escribe una cédula válida (11 dígitos).';
  if (f.holderType === 'empresa') {
    if (f.company.trim().length < 2) e.company = 'Escribe la razón social.';
    const r = f.rnc.replace(/\D/g, '');
    if (r.length !== 9 && r.length !== 11) e.rnc = 'El RNC tiene 9 dígitos (u 11 si es una cédula).';
  }
  if (f.message.length > 1000) e.message = 'El mensaje admite hasta 1000 caracteres.';
  if (!files.length) e.files = 'Añade al menos un archivo.';
  return e;
}
// Dígito verificador de la JCE (el mismo que cedulaChecksumOk() del servidor).
function cedulaOk(d) {
  if (d === '00000000000') return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) { const n = Number(d[i]) * (i % 2 ? 2 : 1); sum += n > 9 ? n - 9 : n; }
  return (10 - (sum % 10)) % 10 === Number(d[10]);
}
const fmtCedula = v => { const d = v.replace(/\D/g, '').slice(0, 11); return d.length > 10 ? `${d.slice(0, 3)}-${d.slice(3, 10)}-${d.slice(10)}` : d.length > 3 ? `${d.slice(0, 3)}-${d.slice(3)}` : d; };

// Solo sale lo cifrado: el sobre (JSON sin nada en claro) y el cifrado de cada archivo, con nombres neutros.
function send(envelope, cts, turnstileToken, onProgress) {
  return new Promise<{ status: number; data: any }>(resolve => {
    const fd = new FormData();
    fd.append('envelope', JSON.stringify({ ...envelope, ...(turnstileToken ? { turnstileToken } : {}) }));
    cts.forEach((ct, n) => fd.append('files[]', new Blob([ct], { type: 'application/octet-stream' }), `${n}.bin`));
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/intake');
    xhr.responseType = 'json';
    xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    xhr.onload = () => resolve({ status: xhr.status, data: xhr.response || {} });
    xhr.onerror = () => resolve({ status: 0, data: { error: 'No se pudo conectar. Revisa tu conexión y vuelve a intentarlo.' } });
    xhr.send(fd);
  });
}

function Field({ id, label, error, hint, children }: { id: string; label: React.ReactNode; error?: React.ReactNode; hint?: React.ReactNode; children?: React.ReactNode }) {
  return <div className={`hin-field${error ? ' is-bad' : ''}`}><label htmlFor={id}>{label}</label>{children}
    {error ? <em id={`${id}-err`} role="alert">{error}</em> : hint ? <small>{hint}</small> : null}</div>;
}

export default function IntakeWindow({ onContinue, turnstile, loadTurnstile }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [f, setF] = useState(EMPTY), [files, setFiles] = useState([]), [errors, setErrors] = useState<Record<string, string>>({}), [error, setError] = useState('');
  const [busy, setBusy] = useState(false), [progress, setProgress] = useState(0), [receipt, setReceipt] = useState(null), [drag, setDrag] = useState(false);
  const root = useRef(null), picker = useRef(null), first = useRef(null);
  const errorRef = useRef(null);
  const [box, setBox] = useState(null), [step, setStep] = useState('');   // la llave pública del administrador (GET /api/intake)
  useEffect(() => {
    const c = new AbortController();
    fetch('/api/intake', { cache: 'no-store', signal: c.signal }).then(r => r.json()).then(d => setBox(d?.ok ? d : { open: false, error: true }))
      .catch(() => { if (!c.signal.aborted) setBox({ open: false, error: true }); });
    return () => c.abort();
  }, []);
  const set = (k, v) => { setF(s => ({ ...s, [k]: v })); setErrors(e => { if (!e[k]) return e; const n = { ...e }; delete n[k]; return n; }); setError(''); };

  // Cloudflare Turnstile, si la plataforma lo exige (el mismo motor que ya cargó «Inicia sesión»).
  const tsRequired = turnstile?.enabled === true && !!turnstile?.siteKey;
  const tsHost = useRef(null), tsWidget = useRef(null);
  useEffect(() => {
    if (!tsRequired || receipt) return;
    let live = true;
    loadTurnstile().then(() => {
      if (!live || !tsHost.current || tsWidget.current !== null) return;
      tsWidget.current = window.turnstile.render(tsHost.current, {
        sitekey: turnstile.siteKey,
        size: window.matchMedia('(max-width: 360px)').matches ? 'compact' : 'normal',
      });
    }).catch(() => live && setError('No se pudo cargar la verificación de Cloudflare. Recarga la página.'));
    return () => { live = false; if (tsWidget.current !== null) { try { window.turnstile?.remove(tsWidget.current); } catch { /* ya no está */ } tsWidget.current = null; } };
  }, [tsRequired, turnstile?.siteKey, loadTurnstile, receipt]);

  function currentTurnstileToken() {
    if (tsWidget.current === null) return '';
    try { return window.turnstile?.getResponse(tsWidget.current) || ''; }
    catch { return ''; }
  }

  function showError(message, focus = errorRef) {
    setError(message);
    requestAnimationFrame(() => focus.current?.focus());
  }

  // Ventana modal: el foco entra, no se escapa con Tab y Escape vuelve al inicio de sesión.
  useLayoutEffect(() => { first.current?.focus(); }, []);
  useEffect(() => { if (receipt) root.current?.querySelector('[data-intake="receipt"] h2')?.focus(); }, [receipt]);
  const keyDown = e => {
    if (e.key === 'Escape' && !busy) { e.stopPropagation(); onContinue(); return; }
    if (e.key !== 'Tab') return;
    const nodes = [...root.current.querySelectorAll('button,input,textarea,a[href],[tabindex="0"]')].filter(n => !n.disabled && n.offsetParent !== null);
    if (!nodes.length) return;
    const a = nodes[0], z = nodes[nodes.length - 1];
    if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
  };

  const total = files.reduce((s, x) => s + x.size, 0);
  const add = list => {
    const next = [...files];
    let why = '';
    for (const file of list) {
      if (next.some(x => x.name === file.name && x.size === file.size)) continue;
      if (next.length >= LIMITS.files) { why = `Máximo ${LIMITS.files} archivos por envío.`; break; }
      if (!file.size) { why = `«${file.name}» está vacío.`; continue; }
      if (file.size > LIMITS.file) { why = `«${file.name}» pasa de 10 MB.`; continue; }
      if (next.reduce((s, x) => s + x.size, 0) + file.size > LIMITS.total) { why = 'El envío pasa de 25 MB en total.'; continue; }
      next.push(file);
    }
    setFiles(next);
    setErrors(e => { const n = { ...e }; if (why) n.files = why; else delete n.files; return n; });
  };

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    const bad = check(f, files);
    setErrors(bad);
    if (Object.keys(bad).length) { setError('Revisa los campos marcados.'); requestAnimationFrame(() => root.current?.querySelector('.is-bad input, .is-bad textarea, .is-bad button')?.focus()); return; }
    if (tsRequired && !currentTurnstileToken()) { showError('Completa la verificación de Cloudflare antes de enviar.', tsHost); return; }
    if (!box?.open) { setError('El buzón del administrador aún no está abierto.'); return; }
    setBusy(true); setError(''); setProgress(0);
    const { avatar, ...rest } = f;
    const personal = { ...rest, name: f.name.trim(), phone: f.phone.trim(), message: f.message.trim(), ...(f.holderType === 'persona' ? { company: '', rnc: '' } : { company: f.company.trim(), rnc: f.rnc.replace(/\D/g, '') }) };
    let sealed;
    try {
      sealed = await sealEnvelope({ publicKey: box.encryption.publicKey, fingerprint: box.encryption.fingerprint, avatar, personal, files,
        onStep: (n, t) => setStep(`Cifrando ${n + 1} de ${t}…`) });
    } catch (err) { setBusy(false); setStep(''); showError(err?.message || 'Este navegador no pudo cifrar el envío.'); return; }
    setStep('');
    const tsToken = currentTurnstileToken();
    if (tsRequired && !tsToken) {
      setBusy(false);
      showError('La verificación de Cloudflare expiró. Complétala y vuelve a enviar.', tsHost);
      return;
    }
    const { status, data } = await send(sealed.envelope, sealed.cts, tsToken, setProgress);
    setBusy(false);
    // el recibo trae la huella de lo que guardó el servidor: se compara con lo que cifró este navegador
    if (status === 200 && data.ok) { setReceipt({ ...data.receipt, local: sealed.local, matches: data.receipt.files.every((x, n) => x.ctSha512 === sealed.local[n]?.ctSha512) }); return; }
    if (data.fields) setErrors(data.fields);
    showError(data.error || 'No se pudo enviar. Intenta de nuevo.');
    if (tsWidget.current !== null) { try { window.turnstile?.reset(tsWidget.current); } catch { /* sigue igual */ } }
  }

  const download = () => {
    const { local, matches, ...signed } = receipt;
    const blob = new Blob([JSON.stringify({ ...signed, verify: 'ML-DSA-87: verifica «signature» sobre los bytes UTF-8 de «signedMessage» con «publicKey» (base64).',
      yourFiles: { note: 'Solo en tu copia: nombre, tamaño y SHA-512 de cada archivo original, y SHA-512 de lo cifrado (igual al firmado).', files: local } }, null, 2)], { type: 'application/json' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `recibo-${receipt.id}.json` });
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const empresa = f.holderType === 'empresa';
  const fid = k => `hin-${uid}-${k}`;
  const aria = k => ({ id: fid(k), 'aria-invalid': errors[k] ? true : undefined, 'aria-describedby': errors[k] ? `${fid(k)}-err` : undefined, disabled: busy });

  return createPortal(<div className="hin-backdrop" data-intake="backdrop">
    <section ref={root} className="hin" role="dialog" aria-modal="true" aria-labelledby={fid('title')} onKeyDown={keyDown} data-intake="window">
      <header className="hin-brand">
        <img className="hin-brand-hashcod" src="/assets/brand/hashcod-codespace-logo.png" width="519" height="142" alt="Hashcod Codespace" />
        <span className="hin-brand-sep" aria-hidden="true" />
        <span className="hin-brand-ocg"><img src="/assets/brand/opencriptg-mark.png" width="126" height="126" alt="" />
          <span className="hin-brand-words"><b>OpencriptG</b><small>by Hashcod</small></span></span>
      </header>

      {receipt ? <div className="hin-body hin-done" data-intake="receipt">
        <span className="hin-seal" aria-hidden="true"><IntakeIcon size={40} /></span>
        <h2 id={fid('title')} tabIndex={-1}>Recibido y firmado</h2>
        <p className="hin-lede">El administrador ya tiene tu envío. Tu navegador cifró tus datos y tus archivos con ML-KEM-1024 antes de mandarlos, y el servidor firmó lo cifrado con Dilithium-5 (ML-DSA-87) al llegar.</p>
        <dl className="hin-receipt">
          <div><dt>Envío</dt><dd className="hin-mono" data-intake="receipt-id">{receipt.id}</dd></div>
          <div><dt>Llegó</dt><dd>{new Date(receipt.receivedAt).toLocaleString('es-DO', { dateStyle: 'medium', timeStyle: 'short' })}</dd></div>
          <div><dt>Firma</dt><dd className="hin-mono" title={receipt.signatureSha3}>{receipt.algorithm} · {short(receipt.signatureSha3)}</dd></div>
          <div><dt>Clave pública</dt><dd className="hin-mono" title={receipt.publicKeySha3}>SHA3-256 {short(receipt.publicKeySha3)}</dd></div>
          <div><dt>Archivos</dt><dd>{receipt.files.length} · {fmtBytes(receipt.local.reduce((s, x) => s + x.size, 0))}</dd></div>
          <div><dt>Lo guardado</dt><dd data-intake="receipt-match" data-ok={receipt.matches}>{receipt.matches ? 'Idéntico a lo que cifró tu navegador' : 'No coincide con lo que cifró tu navegador'}</dd></div>
        </dl>
        <p className="hin-note">Guarda el recibo: con la clave pública que lleva, cualquiera puede comprobar que el envío no cambió. No contiene tus datos personales.</p>
        <button type="button" className="hin-btn" onClick={download} data-intake="download-receipt">Descargar recibo (.json)</button>
      </div>

      : <form id={fid('form')} className="hin-body" onSubmit={submit} noValidate>
        <div className="hin-head">
          <h2 id={fid('title')}>Entrega firmada al administrador</h2>
          <p className="hin-lede">Sube tus archivos con tus datos. <b>Tu navegador</b> los cifra con <b>ML-KEM-1024</b> para la llave del administrador antes de mandarlos, y el servidor firma lo cifrado con <b>Dilithium-5 (ML-DSA-87)</b>: solo el administrador los abre, y cualquier cambio rompe la firma.</p>
        </div>
        {box && !box.open && <p className="hin-closed" role="status" data-intake="closed">{box.error ? 'No se pudo consultar el buzón. Revisa tu conexión y vuelve a abrir esta ventana.' : 'El buzón del administrador aún no está abierto: todavía no ha creado su llave de entregas. Escribe por WhatsApp mientras tanto.'}</p>}
        {box?.open && <p className="hin-key" data-intake="admin-key">Llave del administrador · ML-KEM-1024 · SHA3-256 <span className="hin-mono" title={box.encryption.fingerprint}>{short(box.encryption.fingerprint)}</span></p>}

        <fieldset className="hin-faces" disabled={busy}>
          <legend>Tu cara</legend>
          {Object.keys(FACE_NAMES).map((name, i) => <label key={name} className="hin-face" data-on={f.avatar === name}>
            <input ref={i === 0 ? first : undefined} type="radio" name={fid('face')} value={name} checked={f.avatar === name} onChange={() => set('avatar', name)} data-intake="face" />
            <Face name={name} uid={uid} /><span>{FACE_NAMES[name]}</span></label>)}
        </fieldset>

        <div className="hin-seg" role="radiogroup" aria-label="Quién envía">
          {[['persona', 'Persona'], ['empresa', 'Empresa']].map(([v, l]) => <button key={v} type="button" role="radio" aria-checked={f.holderType === v} disabled={busy} onClick={() => set('holderType', v)} data-intake={`type-${v}`}>{l}</button>)}
        </div>

        <div className="hin-grid">
          {empresa && <Field id={fid('company')} label="Razón social" error={errors.company}><input {...aria('company')} value={f.company} maxLength={120} autoComplete="organization" onChange={e => set('company', e.target.value)} /></Field>}
          {empresa && <Field id={fid('rnc')} label="RNC" error={errors.rnc} hint="9 u 11 dígitos"><input {...aria('rnc')} value={f.rnc} inputMode="numeric" maxLength={13} placeholder="1-01-23456-7" onChange={e => set('rnc', e.target.value.replace(/[^\d-]/g, ''))} /></Field>}
          <Field id={fid('name')} label={empresa ? 'Nombre de quien envía' : 'Nombre completo'} error={errors.name}><input {...aria('name')} value={f.name} maxLength={80} autoComplete="name" onChange={e => set('name', e.target.value)} /></Field>
          <Field id={fid('phone')} label="Teléfono" error={errors.phone}><input {...aria('phone')} type="tel" value={f.phone} maxLength={32} autoComplete="tel" inputMode="tel" placeholder="+1 809 555 0000" onChange={e => set('phone', e.target.value)} /></Field>
          <Field id={fid('cedula')} label="Cédula" error={errors.cedula} hint="11 dígitos"><input {...aria('cedula')} value={f.cedula} inputMode="numeric" maxLength={13} placeholder="000-0000000-0" onChange={e => set('cedula', fmtCedula(e.target.value))} /></Field>
          <Field id={fid('message')} label={<>Mensaje <small>opcional</small></>} error={errors.message}><textarea {...aria('message')} rows={2} value={f.message} maxLength={1000} onChange={e => set('message', e.target.value)} /></Field>
        </div>

        <div className={`hin-drop${drag ? ' is-drag' : ''}${errors.files ? ' is-bad' : ''}`} data-intake="drop"
          onDragOver={e => { e.preventDefault(); if (!busy) setDrag(true); }} onDragLeave={() => setDrag(false)}
          onDrop={e => { e.preventDefault(); setDrag(false); if (!busy) add([...e.dataTransfer.files]); }}>
          <button type="button" className="hin-drop-btn" onClick={() => picker.current?.click()} disabled={busy} aria-describedby={fid('drop-hint')}>
            <IntakeIcon size={30} /><b>Arrastra tus archivos aquí o elige</b>
            <small id={fid('drop-hint')}>Hasta {LIMITS.files} archivos · 10 MB cada uno · 25 MB en total</small>
          </button>
          <input ref={picker} type="file" multiple hidden onChange={e => { add([...e.target.files]); e.target.value = ''; }} data-intake="picker" />
          {errors.files && <em role="alert">{errors.files}</em>}
        </div>
        {!!files.length && <ul className="hin-files" aria-label="Archivos para enviar">
          {files.map((x, i) => <li key={`${x.name}-${x.size}`} data-intake="file"><span className="hin-file-name">{x.name}</span><span className="hin-file-size">{fmtBytes(x.size)}</span>
            <button type="button" aria-label={`Quitar ${x.name}`} disabled={busy} onClick={() => setFiles(files.filter((_, j) => j !== i))}>✕</button></li>)}
          <li className="hin-files-total"><span>{files.length} {files.length === 1 ? 'archivo adjunto' : 'archivos adjuntos'}</span><span>{fmtBytes(total)} de 25 MB</span></li>
        </ul>}

        {tsRequired && <div ref={tsHost} className="hin-turnstile" role="group" aria-label="Verificación de Cloudflare" aria-describedby={error ? fid('error') : undefined} tabIndex={-1} />}
        {busy && <div className="hin-progress" role="progressbar" aria-label="Enviando" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}><i style={{ transform: `scaleX(${progress})` }} /></div>}
        {error && <p ref={errorRef} id={fid('error')} className="hin-error" role="alert" tabIndex={-1} data-intake="error">{error}</p>}
      </form>}

      <footer className="hin-foot">
        <button type="button" className="hin-continue" onClick={onContinue} disabled={busy} data-intake="continue">
          Volver al inicio
        </button>
        {!receipt && <button type="submit" form={fid('form')} className="hin-submit" disabled={busy || !box?.open} data-intake="send">
          {busy ? (step || (progress < 1 ? `Enviando cifrado… ${Math.round(progress * 100)} %` : 'Firmando…')) : !box ? 'Consultando el buzón…' : 'Cifrar y enviar'}
        </button>}
      </footer>
    </section>
  </div>, document.body);
}
