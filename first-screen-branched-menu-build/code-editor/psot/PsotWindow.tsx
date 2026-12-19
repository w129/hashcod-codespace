// «Constancia PSOT» en el MCSI (docs/CODE_EDITOR.md): emite, desde el documento abierto, el mismo certificado que OpencriptG › PSOT.
// Los mismos pasos que en OpencriptG (cuenta destinataria, titular, activo, códigos del certificado y declaración) y la misma emisión:
// POST /api/constancia/seal con la sesión del administrador (firma Ed25519, sello de tiempo RFC 3161, libro, PDF y asignación a la
// cuenta). El activo es el documento: su SHA-512 se calcula en este navegador y el texto nunca se sube. Los códigos (QR, texto y
// Code 128, hasta 6) viajan firmados dentro de la credencial y salen en la página 3 del PDF. Lo que solo existe dentro de OpencriptG
// (el Historial, el Catálogo y la huella DVC del laboratorio) no se finge aquí: la constancia sale sin bloque «laboratory».
// Sin sesión de administrador no se puede emitir (el servidor lo impide): la ventana lo explica y no muestra el formulario.
// Diseño: editor a dos columnas con lista de bloques reordenables y vista previa en vivo, adaptado de los editores y paneles de
// Watermelon UI (MIT) y de los estados vacío/cargando/error de Beautiful UI; tokens zinc del MCSI (como GitDock), modo oscuro,
// «reducir movimiento» y una columna en pantallas pequeñas.
import React from 'react';
import { createPortal } from 'react-dom';
import { renderSVG } from 'uqr';
import MarkdownPsotIcon from '../MarkdownPsotIcon';
import { PSOT_KINDS, PSOT_MAX, PSOT_CODE_ERR, PSOT_EMPTY, codeError, sourceText, catalogSource, fitToKind, code128, sha512Hex, psotDefaults, checkForm, sealPayload, serverFieldErrors } from './psot.mjs';
import './psot.css';

const API = '/api/constancia';
const I = (d, size = 16) => <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const ICONS = {
  qr: <><path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4z" /><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2" /></>,
  text: <><path d="M5 6h14M5 10h14M5 14h9M5 18h6" /></>,
  barcode: <path d="M4 5v14M7 5v14M11 5v14M14 5v14M16 5v14M20 5v14" />,
  shield: <><path d="M12 3 19 6v5c0 4.5-3 7.8-7 10-4-2.2-7-5.5-7-10V6z" /><path d="m9 12 2 2 4-4" /></>,
  lock: <><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>,
  file: <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></>,
  refresh: <><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></>,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  check: <path d="m5 12 5 5 9-10" />,
  flask: <><path d="M9 3h6M10 3v6L4.5 18.5A2 2 0 0 0 6.2 21.5h11.6a2 2 0 0 0 1.7-3L14 9V3" /><path d="M7.5 15h9" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></>,
  download: <path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14" />,
  up: <path d="m6 15 6-6 6 6" />, down: <path d="m6 9 6 6 6-6" />, plus: <path d="M12 5v14M5 12h14" />,
};
const bytes = n => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1).replace('.', ',')} KB` : `${(n / 1048576).toFixed(1).replace('.', ',')} MB`);

async function call(path: string, body?: any) {
  const r = await fetch(API + path, { method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}

// vista previa de un código tal como saldrá en la página 3 del PDF (el QR con uqr, el Code 128 con la tabla del motor de OpencriptG)
function CodeArt({ c }) {
  const v = c.value.trim();
  const bad = codeError(c.kind, c.value, c.label);
  const svg = React.useMemo(() => (c.kind === 'qr' && v && !bad ? renderSVG(v, { ecc: 'Q', border: 2, whiteColor: '#ffffff', blackColor: '#0a0a0a' }) : ''), [c.kind, v, bad]);
  if (!v) return <span className="hps-art-empty">Escribe el valor</span>;
  if (bad) return <span className="hps-art-empty is-bad">{PSOT_CODE_ERR[bad]}</span>;
  if (c.kind === 'qr') return <div className="hps-art-qr" role="img" aria-label="Vista previa del código QR" dangerouslySetInnerHTML={{ __html: svg }} />;
  if (c.kind === 'text') return <pre className="hps-art-text">{v}</pre>;
  const w = code128(v), total = w.reduce((a, b) => a + b, 0) + 20;
  let x = 10;
  return <div className="hps-art-bar">
    <svg viewBox={`0 0 ${total} 40`} preserveAspectRatio="none" role="img" aria-label="Vista previa del código de barras"><rect width={total} height="40" fill="#fff" />
      <g fill="#0a0a0a">{w.map((m, i) => { const r = i % 2 === 0 ? <rect key={i} x={x} y="0" width={m} height="40" /> : null; x += m; return r; })}</g></svg>
    <b>{v}</b>
  </div>;
}

function Sheet({ codes, number }) {
  const shown = codes.filter(c => c.value.trim());
  return <div className="hps-sheet" aria-label="Vista previa de la página de códigos del certificado">
    <div className="hps-sheet-head"><span><b>Hashcod</b> Codespace <i>PSOT</i></span><span>{number || 'HC-AAAA-NNNNNN'} · Página 3</span></div>
    <h4>Códigos del certificado</h4>
    <p>Forman parte de la credencial firmada de la constancia: cualquier cambio rompe la firma.</p>
    {shown.length ? <div className="hps-sheet-grid">{codes.map((c, i) => c.value.trim() && <div key={c.id} className={`hps-sheet-card${c.kind === 'barcode' || (c.kind === 'qr' && c.value.trim().length > 240) ? ' is-wide' : ''}`}>
      <div className="hps-sheet-top"><span>{PSOT_KINDS[c.kind].name.toUpperCase()}</span><span>{i + 1}/{codes.length}</span></div>
      {c.label.trim() && <strong>{c.label.trim()}</strong>}
      <CodeArt c={c} />
      {c.kind === 'qr' && <small>{c.value.trim().replace(/\n+/g, ' · ')}</small>}
      {sourceText(c.source) && <small className="hps-sheet-src">{sourceText(c.source)}</small>}
    </div>)}</div>
      : <div className="hps-sheet-none">{I(ICONS.qr, 22)}<span>Los códigos que añadas aparecen aquí tal como saldrán en el PDF. Sin códigos, el certificado sale con sus 2 páginas de siempre.</span></div>}
    <div className="hps-sheet-foot"><span>Firma Ed25519 · sello RFC 3161</span><span>{shown.length ? 'Página 3 de 3' : ''}</span></div>
  </div>;
}

// «Del catálogo»: elegir un tipo del Catálogo de OpencriptG (10 100 tipos) y generar un valor nuevo con su motor, como en OpencriptG › PSOT.
// Búsqueda en vivo sobre el mismo índice; sin texto muestra los primeros 12, con texto hasta 40. Esc cierra solo esta lista.
function CatalogPicker({ state, onGenerate, onClose, busy }) {
  const [q, setQ] = React.useState('');
  const items = state.index || [];
  const k = q.trim().toLowerCase();
  const list = k ? items.filter(x => x.hay.includes(k)).slice(0, 40) : items.slice(0, 12);
  const cats = new Set(items.map(x => x.cat)).size;
  return <div className="hps-pick" role="dialog" aria-label="Elegir un código del Catálogo de OpencriptG" data-psot="catalog"
    onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); onClose(); } }}>
    <div className="hps-pick-search">{I(ICONS.search, 14)}<input autoFocus value={q} placeholder="Buscar: AES-256, Dilithium, UUID…" aria-label="Buscar en el catálogo" onChange={e => setQ(e.target.value)} disabled={state.status !== 'ready'} />
      {state.status === 'ready' && <small>{items.length.toLocaleString('es-DO')} tipos · {cats} categorías</small>}</div>
    <div className="hps-pick-list" role="listbox" aria-label="Tipos del catálogo">
      {state.status === 'loading' ? <div className="hps-pick-none" role="status"><span className="hps-spin" aria-hidden="true" />Cargando el catálogo de OpencriptG…</div>
        : state.status === 'error' ? <div className="hps-pick-none" role="alert">{state.error}</div>
          : !list.length ? <div className="hps-pick-none">Sin resultados para «{q.trim()}»</div>
            : list.map(x => <button key={x.id} type="button" role="option" aria-selected="false" className="hps-pick-row" disabled={Boolean(busy)} aria-busy={busy === x.id} onClick={() => onGenerate(x)}>
              <strong>{x.label}</strong><small>{[x.catLabel, x.std || '—', x.variant].filter(Boolean).join(' · ')}</small>
              <span className="hps-pick-go" aria-hidden="true">{busy === x.id ? <span className="hps-spin" /> : 'Generar'}</span></button>)}
    </div>
  </div>;
}

function Field({ label, hint, error, wide, children }: { label: React.ReactNode; hint?: string; error?: string; wide?: boolean; children?: React.ReactNode }) {
  return <label className={`hps-field${wide ? ' is-wide' : ''}`}><span>{label}</span>{children}
    {error ? <em role="alert">{error}</em> : hint ? <small>{hint}</small> : null}</label>;
}

export default function PsotWindow({ dark, getCurrent, onToast, loadCatalog, onClose }) {
  const dialog = React.useRef(null), live = React.useRef(true), seq = React.useRef(1);
  const [info, setInfo] = React.useState<any>({ status: 'loading' });         // loading | ready | denied | error
  const [accounts, setAccounts] = React.useState([]);
  const [tab, setTab] = React.useState('form');
  const [asset, setAsset] = React.useState<any>(null);                        // { name, size, digest } del documento
  const [f, setF] = React.useState(PSOT_EMPTY);
  const [codes, setCodes] = React.useState([]);
  const [fe, setFe] = React.useState<any>({});
  const [err, setErr] = React.useState('');
  const [issuing, setIssuing] = React.useState(false);
  const [result, setResult] = React.useState(null);
  const [issued, setIssued] = React.useState(null);
  const [pick, setPick] = React.useState(0);                             // código con el catálogo abierto
  const [cat, setCat] = React.useState<any>({ status: 'idle' });              // el catálogo de OpencriptG (trozo aparte del núcleo)
  const [genBusy, setGenBusy] = React.useState('');

  const readDoc = React.useCallback(async (first) => {
    const cur = getCurrent?.() || { name: 'documento.md', doc: '' };
    const doc = String(cur.doc ?? '');
    const digest = doc.trim() ? await sha512Hex(doc) : '';
    if (!live.current) return;
    setAsset({ name: cur.name, size: new TextEncoder().encode(doc).length, digest, at: Date.now() });
    if (first) { const d = psotDefaults(cur.name, doc); setF(x => ({ ...x, ...d })); }
    setFe(x => ({ ...x, asset: undefined }));
  }, [getCurrent]);

  const load = React.useCallback(() => {
    setInfo({ status: 'loading' });
    call('/status').then(({ status, data }) => {
      if (!live.current) return;
      if (data.ok) setInfo({ status: 'ready', data });
      else if (status === 403) setInfo({ status: 'denied' });
      else setInfo({ status: 'error', error: data.error || 'No se pudo consultar el emisor de constancias.' });
    }, () => live.current && setInfo({ status: 'error', error: 'No se pudo conectar con la plataforma.' }));
  }, []);

  React.useEffect(() => {
    live.current = true; load(); void readDoc(true);
    fetch('/api/admin/accounts', { credentials: 'same-origin', cache: 'no-store' }).then(r => r.json()).then(d => {
      if (live.current && d.ok) setAccounts((d.accounts || []).filter(a => !a.banned && a.email).map(a => a.email));
    }).catch(() => {});
    return () => { live.current = false; };
  }, [load, readDoc]);
  // al abrir y al cambiar de estado, el foco va al primer campo (o al resultado), y si no hay ninguno, a «Cerrar»
  const focusFirst = React.useCallback(() => requestAnimationFrame(() => (dialog.current?.querySelector('[data-autofocus]') || dialog.current?.querySelector('.hps-close'))?.focus()), []);
  React.useEffect(() => { focusFirst(); }, [info.status, focusFirst]);

  const keys = e => {
    if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); onClose(); return; }
    if (e.key !== 'Tab') return;
    const all = [...dialog.current.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href]')].filter(x => x.offsetParent !== null);
    const i = all.indexOf(document.activeElement);
    if (all.length && (e.shiftKey ? i <= 0 : i === all.length - 1)) { e.preventDefault(); all[e.shiftKey ? all.length - 1 : 0].focus(); }
  };

  const set = (k, v) => { setF(x => ({ ...x, [k]: v })); setFe(x => ({ ...x, [k]: undefined })); setErr(''); };
  const addCode = kind => {
    if (codes.length >= PSOT_MAX) return;
    const id = seq.current++;
    setCodes(cs => [...cs, { id, kind, label: '', value: '' }]); setFe(x => ({ ...x, codes: undefined }));
    requestAnimationFrame(() => document.getElementById(`hps-val-${id}`)?.focus());
  };
  const patch = (id, p) => { setCodes(cs => cs.map(c => (c.id === id ? { ...c, ...p } : c))); setFe(x => ({ ...x, codes: undefined })); setErr(''); };
  const move = (id, d) => setCodes(cs => { const a = [...cs], i = a.findIndex(c => c.id === id), j = i + d; if (j < 0 || j >= a.length) return cs; [a[i], a[j]] = [a[j], a[i]]; return a; });
  const remove = id => setCodes(cs => cs.filter(c => c.id !== id));
  const reset = () => { setF({ ...PSOT_EMPTY, ...psotDefaults(asset?.name || '', getCurrent?.()?.doc || '') }); setCodes([]); setFe({}); setErr(''); setResult(null); void readDoc(false); focusFirst(); };

  const issue = async () => {
    const e = checkForm(f, { digest: asset?.digest, codes });
    setFe(e); setErr('');
    if (Object.keys(e).length) { setErr('Revisa los campos marcados.'); requestAnimationFrame(() => dialog.current?.querySelector('[aria-invalid="true"], .hps-codes-err')?.scrollIntoView({ block: 'center', behavior: 'smooth' })); return; }
    setIssuing(true);
    try {
      const { status, data } = await call('/seal', sealPayload(f, asset.digest, codes));
      if (!live.current) return;
      if (data.ok) {
        setResult({ ...data, codes: codes.filter(c => c.value.trim()).length }); setIssued(null); focusFirst();
        onToast?.(`Constancia ${data.number} emitida y asignada a ${data.ownerEmail}.`);
        return;
      }
      setFe(serverFieldErrors(data.fields));
      setErr(status === 403 ? 'Tu sesión de administrador terminó: vuelve a entrar al panel y emite otra vez.' : data.error || 'No se pudo emitir la constancia.');
    } catch { if (live.current) setErr('Se cortó la conexión con la plataforma: no se emitió nada.'); }
    finally { if (live.current) setIssuing(false); }
  };
  const openCatalog = id => {
    setPick(p => (p === id ? 0 : id));
    if (cat.status === 'idle' || cat.status === 'error') {
      setCat({ status: 'loading' });
      Promise.resolve(loadCatalog ? loadCatalog() : Promise.reject(new Error('sin catálogo'))).then(mod => {
        if (live.current) setCat({ status: 'ready', mod, index: mod.catalogIndex() });
      }, () => live.current && setCat({ status: 'error', error: 'No se pudo cargar el catálogo de OpencriptG. Revisa la conexión y vuelve a abrirlo.' }));
    }
  };
  const generate = async (c, item) => {
    setGenBusy(item.id);
    try {
      const raw = await cat.mod.catalogGenerate(item.id);
      if (!live.current) return;
      const { value, cut } = fitToKind(c.kind, raw);
      if (!value.trim()) { onToast?.(`«${item.label}» no da un valor que quepa en un ${PSOT_KINDS[c.kind].short}: elige otro tipo.`); return; }
      patch(c.id, { value, label: c.label || item.label.slice(0, 60), source: catalogSource(item) });
      setPick(0);
      requestAnimationFrame(() => document.getElementById(`hps-val-${c.id}`)?.focus());
      if (cut) onToast?.(`El ${PSOT_KINDS[c.kind].short} tomó la parte que cabe del valor generado (${PSOT_KINDS[c.kind].hint.toLowerCase()}).`);
    } catch (e) { if (live.current) onToast?.(e?.message || 'No se pudo generar.'); }
    finally { if (live.current) setGenBusy(''); }
  };
  const showIssued = async () => {
    setTab('issued');
    const { data } = await call('/list').catch(() => ({ data: {} }));
    if (live.current) setIssued(data.ok ? data.items || [] : []);
  };

  const inf = info.data;
  const missing = inf ? Object.entries(inf.configured || {}).filter(([, ok]) => !ok).map(([k]) => k) : [];
  const ready = info.status === 'ready';
  const inp = (k, label: string, o: any = {}) => <Field label={label} hint={o.hint} error={fe[k]} wide={o.wide}>
    <input className="hps-input" value={f[k]} maxLength={o.max} placeholder={o.ph} type={o.type || 'text'} list={o.list} aria-invalid={Boolean(fe[k])} data-autofocus={o.autofocus || undefined}
      autoComplete="off" spellCheck={false} onChange={e => set(k, e.target.value)} /></Field>;
  const sel = (k, label: string, opts: Record<string, string>) => <Field label={label}><select className="hps-input" value={f[k]} onChange={e => set(k, e.target.value)}>
    {Object.entries(opts).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></Field>;
  const step = (n, title, sub, body) => <section className="hps-step" aria-labelledby={`hps-step-${n}`}>
    <h4 id={`hps-step-${n}`}><span className="hps-num" aria-hidden="true">{n}</span>{title}{sub && <small>{sub}</small>}</h4>{body}</section>;

  const form = <>
    {missing.length > 0 && <p className="hps-warn" role="alert">{I(ICONS.info, 14)}Falta configurar en el servidor: {missing.join(', ')}. No se puede emitir hasta resolverlo.</p>}
    {step(1, 'Cuenta destinataria', 'la verá en «Mis constancias»', <div className="hps-grid">
      {inp('ownerEmail', 'Correo de la cuenta', { wide: true, max: 200, ph: 'cuenta@correo.com', type: 'email', list: 'hps-accounts', autofocus: true, hint: accounts.length ? `${accounts.length} cuentas activas: empieza a escribir para elegir` : 'El servidor comprueba que la cuenta existe antes de firmar' })}
      <datalist id="hps-accounts">{accounts.map(a => <option key={a} value={a} />)}</datalist></div>)}
    {step(2, 'Titular', null, <div className="hps-grid">
      {sel('holderType', 'Tipo', { persona_fisica: 'Persona física', persona_juridica: 'Persona jurídica' })}
      {inp('taxId', 'Cédula / RNC', { max: 20, ph: 'Opcional · se guarda cifrada' })}
      {inp('holderName', 'Nombre o razón social', { wide: true, max: 200, ph: 'Nombre completo' })}</div>)}
    {step(3, 'Activo', 'el documento no se sube: solo su SHA-512', <>
      <div className={`hps-asset${fe.asset ? ' is-bad' : ''}`}>
        <span className="hps-asset-ic" aria-hidden="true">{I(ICONS.file, 18)}</span>
        <div className="hps-asset-t">
          <strong>{asset?.name || 'Leyendo el documento…'}</strong>
          {asset && (asset.digest ? <code title={asset.digest}>SHA-512 · {asset.digest.slice(0, 24)}…</code> : <small>Documento vacío</small>)}
          {asset && <small>{bytes(asset.size)} · leído a las {new Date(asset.at).toLocaleTimeString('es-DO', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</small>}
        </div>
        <button type="button" className="hgd-btn hps-reread" onClick={() => void readDoc(false)} title="Si cambiaste el documento, vuelve a calcular su huella">{I(ICONS.refresh, 14)}Volver a leer</button>
      </div>
      {fe.asset && <em className="hps-ferr" role="alert">{fe.asset}</em>}
      <div className="hps-grid">
        {inp('assetName', 'Nombre del activo', { wide: true, max: 200, ph: 'Ej. Skill de instalación' })}
        {sel('assetType', 'Tipo de activo', inf?.assetTypes || { skill: 'Skill' })}
        {inp('version', 'Versión', { max: 60, ph: '1.0' })}
        {sel('visibility', 'Visibilidad', { public: 'Pública (se ve en la verificación)', private: 'Privada (solo estado y sello)' })}
        {sel('aiUse', 'Uso de IA', inf?.aiUse || { none: 'Ninguno' })}
        {inp('description', 'Descripción', { wide: true, max: 500, ph: 'Opcional, hasta 500 caracteres' })}
      </div></>)}
    {step(4, 'Códigos del certificado', `${codes.length}/${PSOT_MAX} · página 3 del PDF`, <>
      <div className="hps-add">{['qr', 'text', 'barcode'].map(k => <button key={k} type="button" className="hps-add-btn" data-psot-add={k} disabled={codes.length >= PSOT_MAX} onClick={() => addCode(k)}>
        <span className="hps-add-ic" aria-hidden="true">{I(ICONS[k], 15)}</span><span><strong>+ {k === 'barcode' ? 'Código de barras' : k === 'qr' ? 'QR' : 'Código de texto'}</strong><small>{PSOT_KINDS[k].short}</small></span></button>)}</div>
      {codes.length ? <ol className="hps-codes">{codes.map((c, i) => {
        const k = PSOT_KINDS[c.kind], why = codeError(c.kind, c.value, c.label), count = [...c.value].length;
        return <li key={c.id} className={`hps-code${why ? ' is-bad' : ''}`} data-psot-code={c.kind}>
          <div className="hps-code-head"><span className="hps-kind">{I(ICONS[c.kind], 14)}{k.name}</span><span className="hps-idx">{i + 1}/{codes.length}</span>
            <span className="hps-code-acts">
              <button type="button" className="hgd-btn hgd-btn--ghost hgd-btn--icon" aria-label={`Subir el código ${i + 1}`} title="Subir" disabled={i === 0} onClick={() => move(c.id, -1)}>{I(ICONS.up, 14)}</button>
              <button type="button" className="hgd-btn hgd-btn--ghost hgd-btn--icon" aria-label={`Bajar el código ${i + 1}`} title="Bajar" disabled={i === codes.length - 1} onClick={() => move(c.id, 1)}>{I(ICONS.down, 14)}</button>
              <button type="button" className="hgd-btn hgd-btn--ghost hgd-btn--icon" aria-label={`Quitar el código ${i + 1}`} title="Quitar" onClick={() => remove(c.id)}>{I(ICONS.close, 14)}</button>
            </span></div>
          <Field label={<>Etiqueta <small>opcional</small></>}><input className="hps-input" value={c.label} maxLength={60} placeholder={c.kind === 'barcode' ? 'Ej. Lote' : c.kind === 'qr' ? 'Ej. Repositorio' : 'Ej. Huella SHA-256'} onChange={e => patch(c.id, { label: e.target.value })} /></Field>
          <Field label={<>Valor <small className={count > k.max ? 'is-over' : ''}>{count}/{k.max}</small></>} error={why && c.value.trim() ? PSOT_CODE_ERR[why] : ''} hint={k.hint}>
            {c.kind === 'barcode'
              ? <input id={`hps-val-${c.id}`} className="hps-input hps-mono" value={c.value} spellCheck={false} placeholder="OCG-2026-000123" aria-invalid={Boolean(why)} onChange={e => patch(c.id, { value: e.target.value, source: undefined })} />
              : <textarea id={`hps-val-${c.id}`} className="hps-input hps-mono" rows={c.kind === 'text' ? 4 : 3} value={c.value} spellCheck={false} placeholder={c.kind === 'qr' ? 'https://… o cualquier texto' : 'sha256: …\nversión: …'} aria-invalid={Boolean(why)} onChange={e => patch(c.id, { value: e.target.value, source: undefined })} />}
          </Field>
          <div className="hps-code-foot">
            <button type="button" className="hgd-btn" data-psot="from-catalog" aria-expanded={pick === c.id} onClick={() => openCatalog(c.id)}>{I(ICONS.flask, 14)}Del catálogo</button>
            {sourceText(c.source) && c.value.trim() && <small className="hps-src" data-psot="source">{I(ICONS.flask, 12)}{sourceText(c.source)}</small>}
          </div>
          {pick === c.id && <CatalogPicker state={cat} busy={genBusy} onGenerate={item => void generate(c, item)} onClose={() => { setPick(0); requestAnimationFrame(() => document.getElementById(`hps-val-${c.id}`)?.focus()); }} />}
        </li>;
      })}</ol> : <p className="hps-empty">Sin códigos: el certificado sale con sus 2 páginas de siempre. Añade QR, texto o barras y se imprimen firmados en una página 3.</p>}
      {fe.codes && <em className="hps-ferr hps-codes-err" role="alert">{fe.codes}</em>}
      <p className="hps-note">{I(ICONS.info, 13)}«Del catálogo» genera el valor aquí mismo con el Catálogo de OpencriptG (sus 10 100 tipos y sus motores) y lo deja firmado con su procedencia. El Historial y la huella DVC solo existen dentro de OpencriptG: la constancia sale sin el bloque del laboratorio.</p></>)}
    {step(5, 'Declaración', null, <>
      <label className={`hps-decl${fe.declaration ? ' is-bad' : ''}`}><input type="checkbox" checked={f.declaration} aria-invalid={Boolean(fe.declaration)} onChange={e => set('declaration', e.target.checked)} />
        <span>{inf?.declaration || 'El solicitante declara que es autor o titular legítimo del activo registrado.'}</span></label>
      {fe.declaration && <em className="hps-ferr" role="alert">{fe.declaration}</em>}</>)}
  </>;

  const done = result && <div className="hps-result" role="status" data-psot="result">
    <span className="hps-result-ic" aria-hidden="true">{I(ICONS.check, 22)}</span>
    <strong>Constancia {result.number} emitida</strong>
    <p>Asignada a {result.ownerEmail} · {result.genTimeAst}{result.codes ? ` · ${result.codes} código${result.codes > 1 ? 's' : ''} en la página 3` : ''}</p>
    <dl><div><dt>Huella</dt><dd><code title={result.fingerprint}>{String(result.fingerprint).slice(0, 32)}…</code></dd></div><div><dt>Verificación</dt><dd><code>{result.verifyUrl}</code></dd></div></dl>
    <div className="hps-result-acts">
      <a className="hgd-btn hgd-btn--primary" data-autofocus href={`${API}/file/${encodeURIComponent(result.number)}.pdf?inline=1`} target="_blank" rel="noopener">{I(ICONS.file, 14)}Ver el certificado</a>
      <a className="hgd-btn" href={`${API}/file/${encodeURIComponent(result.number)}.pdf`} download={`${result.number}.pdf`}>{I(ICONS.download, 14)}PDF</a>
      <a className="hgd-btn" href={`${API}/file/${encodeURIComponent(result.number)}.cod`} download={`${result.number}.cod`}>{I(ICONS.download, 14)}.cod</a>
      <a className="hgd-btn" href={result.verifyUrl} target="_blank" rel="noopener noreferrer">{I(ICONS.shield, 14)}Verificar</a>
    </div>
    <button type="button" className="hgd-btn hgd-btn--ghost" onClick={reset}>{I(ICONS.plus, 14)}Emitir otra</button>
  </div>;

  const list = issued === null ? <div className="hps-state" aria-busy="true"><span className="hgd-sr" role="status">Cargando constancias…</span>{[86, 70, 78].map(w => <span key={w} className="hgd-skel" style={{ width: `${w}%` }} aria-hidden="true" />)}</div>
    : !issued.length ? <div className="hps-hero">{I(ICONS.file, 22)}<b>Aún no hay constancias</b></div>
      : <ul className="hps-issued">{issued.slice(0, 80).map(x => <li key={x.number} className={x.status === 'revocada' ? 'is-off' : ''}>
        <div><strong>{x.number}</strong><small>{x.asset_name} · {x.holder_name}{x.owner_email ? ` → ${x.owner_email}` : ''}</small></div>
        <span className="hps-badge">{x.status === 'revocada' ? 'Revocada' : 'Vigente'}</span>
        <a className="hgd-btn hgd-btn--ghost hgd-btn--icon" href={`${API}/file/${encodeURIComponent(x.number)}.pdf?inline=1`} target="_blank" rel="noopener" title="Ver PDF" aria-label={`Ver el PDF de ${x.number}`}>{I(ICONS.file, 14)}</a>
      </li>)}</ul>;

  const body = info.status === 'loading' ? <div className="hps-state hps-pad" aria-busy="true"><span className="hgd-sr" role="status">Comprobando la sesión de administrador…</span>{[92, 64, 80, 70].map(w => <span key={w} className="hgd-skel" style={{ width: `${w}%` }} aria-hidden="true" />)}</div>
    : info.status === 'denied' ? <div className="hps-hero hps-pad" role="alert" data-psot="denied">
      <span className="hps-hero-ic" aria-hidden="true">{I(ICONS.lock, 22)}</span>
      <b>Solo el administrador emite constancias PSOT</b>
      <p>La firma y el sello de tiempo los pone la plataforma con la sesión del administrador, igual que en OpencriptG. Entra al panel de administración en este navegador y vuelve a abrir esta ventana.</p>
      <p className="hps-muted">Si eres una cuenta, pide tu constancia desde «Mis constancias»: el administrador la emite y te llega allí.</p>
      <button type="button" className="hgd-btn" onClick={load}>{I(ICONS.refresh, 14)}Comprobar otra vez</button>
    </div>
      : info.status === 'error' ? <div className="hps-hero hps-pad" role="alert"><b>No se pudo abrir</b><p>{info.error}</p><button type="button" className="hgd-btn" onClick={load}>Reintentar</button></div>
        : tab === 'issued' ? <div className="hps-pad">{list}</div>
          : <div className="hps-wrap">
            <div className="hps-form">{result ? done : form}</div>
            <aside className="hps-stage" aria-label="Vista previa">
              <div className="hps-stage-head"><span>{I(ICONS.shield, 14)}Vista previa · página de códigos</span><span title={inf?.issuerDid}>{inf?.issuerDid}</span></div>
              <Sheet codes={codes} number={result?.number} />
              <p className="hps-note">{I(ICONS.info, 13)}Las páginas 1 y 2 del certificado (datos, sello de tiempo y verificación) son las mismas que emite OpencriptG.</p>
            </aside>
          </div>;

  return createPortal(<div className="hce-modal-backdrop hps-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div ref={dialog} className={`hps${dark ? ' is-dark' : ''}`} role="dialog" aria-modal="true" aria-labelledby="hps-title" onKeyDown={keys} data-psot="window">
      <header className="hps-head">
        <span className="hps-logo" aria-hidden="true"><MarkdownPsotIcon width={38} height={20} /></span>
        <div className="hps-title"><h3 id="hps-title">Constancia PSOT</h3><p>El mismo certificado que emite OpencriptG, con el documento abierto como activo.</p></div>
        <span className={`hps-status is-${ready ? (missing.length ? 'wait' : 'on') : info.status === 'loading' ? 'wait' : 'off'}`} role="status" data-psot="status">
          {ready ? (missing.length ? 'Falta configuración' : 'Administrador') : info.status === 'loading' ? 'Comprobando…' : info.status === 'denied' ? 'Sin sesión de administrador' : 'Sin conexión'}</span>
        {ready && <div className="hps-seg" role="tablist" aria-label="Sección">
          {[['form', 'Emitir'], ['issued', 'Emitidas']].map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => (k === 'issued' ? void showIssued() : setTab(k))}>{l}</button>)}
        </div>}
        <button type="button" className="hgd-btn hgd-btn--ghost hgd-btn--icon hps-close" aria-label="Cerrar" onClick={onClose}>{I(ICONS.close)}</button>
      </header>
      <main className="hps-main">{body}</main>
      {ready && tab === 'form' && !result && <footer className="hps-foot">
        {err ? <span className="hps-foot-err" role="alert">{I(ICONS.info, 14)}{err}</span>
          : <span className="hps-foot-hint">{codes.filter(c => c.value.trim()).length} código(s) · firma Ed25519 · sello RFC 3161</span>}
        <button type="button" className="hgd-btn" disabled={issuing} onClick={reset}>Limpiar</button>
        <button type="button" className="hgd-btn hgd-btn--primary hps-issue" data-psot="issue" disabled={issuing || missing.length > 0 || !asset} aria-busy={issuing} onClick={() => void issue()}>
          {issuing ? <span className="hps-spin" aria-hidden="true" /> : I(ICONS.shield, 14)}{issuing ? 'Firmando y sellando…' : 'Emitir certificado'}</button>
      </footer>}
    </div>
  </div>, document.body);
}
