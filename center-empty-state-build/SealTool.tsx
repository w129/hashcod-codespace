import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import { Checkbox } from './animate-ui/checkbox-radix';
import { Progress } from './animate-ui/progress-radix';
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from './animate-ui/accordion-radix';
import { PdfPreview } from './FilePreview';
import FilePreview from './SealFilePreview';
import SealIcon from './SealIcon';
import { merkleRoot, sha512File, sha512Text } from './seal-hash';
import { takeSealPrefill } from './seal-prefill';
import SealIntegrations from './SealIntegrations';
import SealSummary from './SealSummary';
import HscWallet from './HscWallet';
import SealProject from './SealProject';
import { SealRequestsQueue, SealSelfRequest, MyRequestsList, RequestUpdates } from './SealRequests';
import RentalSealModal from './RentalSealModal';
import QslBadge from './QslBadge';
import { useAddons } from './addons-state';
import { SEPARATE_EXTRAS } from './checkout-data';
import { priceText, useRaasPrices } from './raas-prices';
import './tokenization.css';
import './pdf-extract.css';
import './seal-tool.css';

// Constancia de integridad de activos de IA. Two modes:
//  - Accounts (default, from the platform): free — no signature. "Mis constancias": only the approved (vigente)
//    constancias the administrator destined to this account, with PDF/.cod and the public verification link.
//  - Admin (`admin`, inline in the admin dashboard > Negocio > Constancias): sealing and fabrication. The operator
//    fills the form plus the destination account, the browser hashes the asset locally (the file is never uploaded)
//    and the server signs, time-stamps (RFC 3161), registers, renders the PDF + .cod and assigns it to that account.
const API = '/api/constancia';
const HOLDER_TYPES = { persona_fisica: 'Persona física', persona_juridica: 'Persona jurídica' };
const EMPTY = { ownerEmail: '', holderType: 'persona_fisica', holderName: '', taxId: '', holderDid: '', assetName: '', assetType: 'model', version: '', description: '', aiUse: 'none', visibility: 'public', license: '', declaration: false, aiGenerator: '', aiPrompt: '', aiHuman: '', aiFiles: {}, aiPromptSha512: '' };
const FIELD_ERRORS = {
  ownerEmail: 'Escribe el correo de la cuenta destinataria.', holderName: 'Indica el nombre o la razón social.', assetName: 'Indica el nombre del activo.', version: 'Indica la versión.', declaration: 'Debes aceptar la declaración de autoría.',
  asset: 'Selecciona el archivo del activo.', taxId: 'Cédula/RNC no válido.', holderDid: 'DID no válido (did:web:… o did:key:…).', assetType: 'Tipo no válido.', aiUse: 'Elige el uso de IA.',
  aiGenerator: 'Máximo 120 caracteres.', aiFiles: 'Revisa la procedencia por archivo.', aiHuman: 'Máximo 500 caracteres.', aiPrompt: 'No se pudo calcular la huella del prompt.',
};
const GENERATED = ['Número de constancia', 'Hash del activo o raíz Merkle', 'ID de la credencial (urn:uuid)', 'Hora oficial de la TSA (RFC 3161) y hora AST', 'DID del emisor e ID de la llave', 'Firma Ed25519 (eddsa-jcs-2022)', 'Token RFC 3161', 'Huella de la constancia',
  'URL de verificación y QR', 'Semilla del sello visual', 'Versión de la plantilla'];

const size = n => (n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`);
const MISSING = {
  issuer: 'la llave del emisor (HASHCOD_SEAL_ED25519_SEED_B64)', tsa: 'la autoridad de sello de tiempo (HASHCOD_TSA_URL)',
  storage: 'las extensiones PHP pdo_sqlite y zip', crypto: 'la extensión PHP sodium', openssl: 'el comando openssl (sello de tiempo RFC 3161)', render: 'Python con reportlab, pypdf y Pillow (generación del PDF)',
};

async function api(path: string, options?: Record<string, any>) {
  const response = await fetch(API + path, { credentials: 'same-origin', ...options, headers: { ...(options?.json ? { 'Content-Type': 'application/json' } : {}), ...options?.headers }, body: options?.json ? JSON.stringify(options.json) : options?.body });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}

function Field({ label, error, children, hint, wide }: { label: React.ReactNode; error?: any; children?: React.ReactNode; hint?: React.ReactNode; wide?: boolean }) {
  return <label className={`hst-field${wide ? ' hst-field--wide' : ''}`}><span>{label}</span>{children}{hint && <small>{hint}</small>}{error && <em role="alert">{error}</em>}</label>;
}

const dateText = value => { const d = value ? new Date(String(value).replace(' ', 'T')) : null; return d && !isNaN(d as any) ? d.toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' }) : (value || ''); };

/** Accounts: the approved constancias destined to the signed-in account. No signature, nothing to fabricate. */
function MyConstancias({ onClose }) {
  const [state, setState] = useState({ status: 'loading', items: [], canIssue: false, rental: null, error: '' });
  const [asking, setAsking] = useState(false);     // legacy admin-queue request form
  const [emitOpen, setEmitOpen] = useState(false); // hourly-plan direct issuance modal («ventanita»)
  const [justIssued, setJustIssued] = useState(null);
  // the PSOT certificate is sold apart: asking for a constancia needs an administrator's assignment (account-addons-lib.php)
  const psot = useAddons().includes('psot');
  const psotExtra = SEPARATE_EXTRAS.find(x => x.key === 'psot');
  const prices = useRaasPrices();
  const psotPrice = psotExtra && prices?.[psotExtra.raasKey] ? `${priceText(prices[psotExtra.raasKey].price)} ${psotExtra.priceNote}, en tu RaaS del mes` : 'Se cobra con RaaS';
  useEffect(() => { if (!psot) setAsking(false); }, [psot]);
  const [requestsTick, setRequestsTick] = useState(0);
  const [pdf, setPdf] = useState(null);           // { number, blob }
  const [opening, setOpening] = useState('');
  const [copied, setCopied] = useState('');        // `${number}:${what}` for a short confirmation
  const [projects, setProjects] = useState<{ byNumber: Record<string, any>; domain: string; limits: any; ready?: boolean }>({ byNumber: {}, domain: '', limits: null });   // tokenized projects (mode A)
  const [projectOf, setProjectOf] = useState('');  // number of the constancia whose project panel is open
  const dialog = useRef(null), alive = useRef(true);
  const copy = async (key, text) => {
    try { await navigator.clipboard.writeText(text); setCopied(key); } catch { setCopied(`${key}:fail`); }
    setTimeout(() => { if (alive.current) setCopied(current => (current.startsWith(key) ? '' : current)); }, 1800);
  };
  const reduce = useReducedMotion();
  const load = useCallback(async () => {
    setState(s => ({ ...s, status: s.items.length ? 'refreshing' : 'loading', error: '' }));
    const [{ status, data }, hosted] = await Promise.all([api('/mine').catch(() => ({ status: 0, data: {} })), api('/mine/projects').catch(() => ({ status: 0, data: {} }))]);
    if (!alive.current) return;
    if (hosted.data.ok) setProjects({ byNumber: Object.fromEntries(hosted.data.projects.map(p => [p.number, p])), domain: hosted.data.domain, limits: hosted.data.limits, ready: hosted.data.ready !== false });
    if (status === 401) { setState({ status: 'signin', items: [], canIssue: false, rental: null, error: data.error || '' }); return; }
    if (!data.ok) { setState(s => ({ ...s, status: 'error', error: data.error || 'No se pudieron leer tus constancias.' })); return; }
    setState({ status: 'ok', items: data.items, canIssue: data.canIssue === true, rental: data.rental || null, error: '' });
  }, []);
  useEffect(() => { alive.current = true; load(); return () => { alive.current = false; }; }, [load]);
  useEffect(() => {
    const previous = document.body.style.overflow; document.body.style.overflow = 'hidden';
    const onKey = event => { if (event.key === 'Escape') { if (emitOpen) setEmitOpen(false); else if (pdf) setPdf(null); else if (projectOf) setProjectOf(''); else onClose(); } };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = previous; window.removeEventListener('keydown', onKey); };
  }, [onClose, emitOpen, pdf, projectOf]);
  useEffect(() => { dialog.current?.querySelector('[data-autofocus]')?.focus(); }, [state.status, pdf, projectOf]);
  const projectItem = projectOf ? state.items.find(i => i.number === projectOf) : null;
  const projectChanged = (number, project, action) => setProjects(current => {
    const byNumber = { ...current.byNumber };
    if (action === 'delete' || !project) delete byNumber[number]; else byNumber[number] = project;
    return { ...current, byNumber };
  });
  const file = (number, ext) => `${API}/mine/file/${number}.${ext}`;
  const preview = async number => {
    setOpening(number);
    try { const response = await fetch(file(number, 'pdf') + '?inline=1', { credentials: 'same-origin' }); if (response.ok && alive.current) setPdf({ number, blob: await response.blob() }); }
    catch { /* the download link still works */ }
    if (alive.current) setOpening('');
  };
  return createPortal(<div className="htk-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <motion.section ref={dialog} id="d5SealTool" className="htk-shell htk-shell--wide hpx hst" role="dialog" aria-modal="true" aria-labelledby="hst-title"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: .985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: reduce ? 0 : .2 }}>
      <header className="htk-header">
        <div className="htk-title-group"><span className="htk-mark"><SealIcon /></span>
          <div><span className="htk-eyebrow">Hashcod · PSOT</span><h2 id="hst-title">{pdf ? `Constancia ${pdf.number}` : projectItem ? `Proyecto de ${projectItem.number}` : asking ? 'Solicitar una constancia' : 'Mis constancias'}</h2></div></div>
        <button className="htk-icon-button" type="button" aria-label="Cerrar" onClick={onClose}>×</button>
      </header>
      {pdf ? <div className="hst-body">
        <div className="hst-actions hst-actions--start"><button type="button" className="htk-button" data-autofocus onClick={() => setPdf(null)}>← Volver a mis constancias</button>
          <a className="htk-button htk-button--primary" href={file(pdf.number, 'pdf')} download>Descargar PDF</a></div>
        <div className="hst-sheet"><PdfPreview blob={pdf.blob} /></div>
      </div> : projectItem && projects.limits ? <SealProject key={projectItem.number} item={projectItem} project={projects.byNumber[projectItem.number] || null} domain={projects.domain} limits={projects.limits} ready={projects.ready !== false}
        onBack={() => setProjectOf('')} onChange={(project, action) => projectChanged(projectItem.number, project, action)} />
      : asking ? <SealSelfRequest onCancel={() => setAsking(false)} onSent={() => { setAsking(false); setRequestsTick(t => t + 1); }} />
      : <div className="hst-body" aria-busy={state.status === 'loading'}>
        <p className="htk-muted">Constancias de integridad aprobadas para tu cuenta. Cada una es una credencial firmada con sello de tiempo, verificable por cualquiera con su enlace o con <code>hcod verify</code>.</p>
        {state.status !== 'signin' && state.status !== 'loading' && (state.canIssue ? (
          <div className="hst-actions hst-actions--start" data-testid="rental-emit-bar">
            <button type="button" className="htk-button htk-button--primary" data-testid="rental-emit-open" onClick={() => setEmitOpen(true)}>Enviar / emitir constancia</button>
            <span className="hst-plan-pill">Plan {state.rental?.plan} activo</span>
            <small className="htk-muted">Se abrirá una ventana para poner tus datos. La hoja 3 del PDF incluye automáticamente Dilithium-5, HMAC-SHA-512 y AES-256-GCM.</small>
          </div>
        ) : (
          <div className="hst-addon-note" role="note" data-testid="rental-emit-locked">
            <b>Emisión de certificados disponible solo con plan por horas</b>
            <p className="htk-muted">Solo las cuentas que entraron con un plan por horas (5h, 15h o 24h) pueden emitir certificados directamente.{psot ? '' : ` ${psotPrice}.`} Tus constancias aprobadas siguen disponibles abajo.</p>
          </div>
        ))}
        {justIssued && <div className="htk-notice" role="status" data-testid="rental-emit-success">
          <div>Constancia <b>{justIssued.number}</b> emitida (hoja 3: AES-256-GCM texto · HMAC-SHA-512 QR · Dilithium-5 barras · Líneas QSL). <a href={file(justIssued.number, 'pdf')} download>Descargar PDF</a></div>
          {justIssued.qsl && <QslBadge qsl={justIssued.qsl} compact />}
        </div>}
        {state.status !== 'signin' && <RequestUpdates tick={requestsTick} />}
        {state.status === 'loading' && <ul className="hst-list hst-list--skeleton" aria-hidden="true">{[0, 1].map(i => <li key={i}><span /><span /></li>)}</ul>}
        {state.status === 'signin' && <div className="hst-empty"><b>Inicia sesión con tu cuenta</b><p className="htk-muted">{state.error || 'Tus constancias se muestran cuando entras con la cuenta a la que fueron destinadas.'}</p></div>}
        {state.status === 'error' && <p className="htk-error" role="alert">{state.error} <button type="button" className="htk-button" onClick={load}>Reintentar</button></p>}
        {['ok', 'refreshing'].includes(state.status) && state.items.length === 0 && <div className="hst-empty"><b>Aún no tienes constancias aprobadas</b>
          <p className="htk-muted">{state.canIssue ? 'Usa «Enviar / emitir constancia» arriba para emitir tu primer certificado.' : 'Cuando tengas una constancia emitida para tu cuenta, aparecerá aquí lista para descargar y verificar.'}</p></div>}
        {state.items.length > 0 && <p className="hst-mine-note htk-muted" role="note"><b>Todo viaja en el PDF.</b> Cada PDF lleva dentro el paquete <code>.cod</code> y la credencial de contenido firmada (origen digital y procedencia de IA): quien solo reciba el PDF puede extraerlos y verificarlos sin esta plataforma.</p>}
        {state.items.length > 0 && <ul className="hst-list hst-mine" aria-label="Mis constancias">
          {state.items.map((item, i) => <motion.li key={item.number} initial={reduce ? false : { opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: reduce ? 0 : Math.min(i, 8) * .03 }}>
            <div className="hst-mine-main"><b>{item.number}</b> <span className="hst-badge">Aprobada</span>
              <span className="hst-mine-asset">{item.asset_name} · v{item.version}</span>
              <small>{item.holder_name} · sellada {dateText(item.tsa_gen_time)}</small></div>
            <div className="hst-actions">
              <button type="button" className="htk-button" data-autofocus={i === 0 ? true : undefined} disabled={opening === item.number} onClick={() => preview(item.number)}>{opening === item.number ? 'Abriendo…' : 'Ver'}</button>
              <a className="htk-button" href={file(item.number, 'pdf')} download title="PDF/A con el paquete .cod y la credencial de contenido incrustados">PDF</a>
              <a className="htk-button" href={file(item.number, 'cod')} download>.cod</a>
              <a className="htk-button" href={file(item.number, 'jsonld')} download title="Credencial W3C firmada, verificable sin esta plataforma">JSON-LD</a>
              <a className="htk-button" href={file(item.number, 'content-credential.json')} download title="Manifiesto firmado que enlaza el archivo, su procedencia de IA y esta constancia (inspirado en C2PA)">Manifiesto</a>
              {item.otsReady && <a className="htk-button" href={file(item.number, 'ots')} download title={item.otsHeight ? `Confirmada en Bitcoin, bloque ${item.otsHeight}` : 'Anclaje en Bitcoin en curso (OpenTimestamps)'}>{item.otsHeight ? `Bitcoin · bloque ${item.otsHeight.toLocaleString('es')}` : 'Bitcoin (.ots)'}</a>}
              {item.visibility === 'public' && <a className="htk-button" href={'/api/constancia/public/hsc/' + item.number} download={item.number + '.hsc.json'}>Descargar HSC</a>}
              <a className="htk-button" href={item.verifyUrl.replace(/^https:\/\/[^/]+/, '')} target="_blank" rel="noreferrer">Verificar ↗</a>
              {projects.limits && (item.status === 'vigente' || projects.byNumber[item.number]) && <button type="button" className="htk-button hst-project-open" onClick={() => setProjectOf(item.number)}
                title="Aloja los archivos de esta constancia en su propia dirección https">{projects.byNumber[item.number] ? (projects.byNumber[item.number].status === 'published' ? 'Proyecto · publicado' : projects.byNumber[item.number].status === 'taken_down' ? 'Proyecto · retirado' : 'Proyecto · borrador') : 'Publicar como proyecto'}</button>}
            </div>
            {item.qsl && <QslBadge qsl={item.qsl} />}
            <div className="hst-share" role="group" aria-label={`Compartir ${item.number}`}>
              <button type="button" className="hst-share-btn" onClick={() => copy(`${item.number}:link`, item.verifyUrl.replace(/\?.*$/, ''))}>{copied === `${item.number}:link` ? 'Enlace copiado' : copied === `${item.number}:link:fail` ? 'No se pudo copiar' : 'Copiar enlace de verificación'}</button>
              <button type="button" className="hst-share-btn" onClick={() => copy(`${item.number}:badge`, item.badgeSnippet)}>{copied === `${item.number}:badge` ? 'Código copiado' : copied === `${item.number}:badge:fail` ? 'No se pudo copiar' : 'Copiar insignia para tu web'}</button>
              <img className="hst-share-badge" src={`/badge/${item.number}.svg`} alt="" height="20" loading="lazy" />
            </div>
            {(item.aiProvenance || item.aiProvenanceFiles) && <details className="hst-provenance">
              <summary>Procedencia de IA · {item.aiUseLabel}</summary>
              <dl>
                {item.aiProvenance?.generator && <><dt>Modelo o herramienta</dt><dd>{item.aiProvenance.generator}</dd></>}
                {item.aiProvenance?.humanContribution && <><dt>Aporte humano</dt><dd>{item.aiProvenance.humanContribution}</dd></>}
                {item.aiProvenance?.promptDigest && <><dt>Huella del prompt</dt><dd className="hst-mono">{item.aiProvenance.promptDigest.value.slice(0, 48)}…</dd></>}
              </dl>
              {item.aiProvenanceFiles && <ul>{item.aiProvenanceFiles.map(f => <li key={f.path}><b>{f.path}</b>{f.generator ? ` · ${f.generator}` : ''}{f.humanContribution ? ` · ${f.humanContribution}` : ''}</li>)}</ul>}
              <small>Firmada dentro de la constancia: no se puede cambiar después de emitida.</small>
            </details>}
          </motion.li>)}
        </ul>}
        {state.status !== 'signin' && <MyRequestsList tick={requestsTick} />}
      </div>}
      <footer className="htk-footer"><span className="htk-muted">Credencial W3C firmada (Ed25519) con sello de tiempo RFC 3161 · Hoja 3: Dilithium-5, HMAC-SHA-512 y AES-256-GCM.</span></footer>
    </motion.section>
    {emitOpen && state.canIssue && (
      <RentalSealModal
        rental={state.rental}
        onClose={() => setEmitOpen(false)}
        onIssued={res => { setEmitOpen(false); setJustIssued(res); load(); }}
      />
    )}
  </div>, document.body);
}

export default function SealTool({ onClose, admin = false }: { onClose?: () => void; admin?: boolean }) {
  if (!admin) return <MyConstancias onClose={onClose} />;
  return <SealAdmin />;
}

/** Admin dashboard only: sealing and fabrication, destined to an account. Rendered inline (no modal). */
function SealAdmin() {
  const [info, setInfo] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [assigning, setAssigning] = useState({ number: '', email: '', error: '' });
  const [tab, setTab] = useState('issue');
  // A tokenization request can open this form with its file name, contact and AI provenance already filled in.
  const [prefill, setPrefill] = useState(takeSealPrefill);
  const [remote, setRemote] = useState(null);         // hash sent by an account's self-service request (no file here)
  const [form, setForm] = useState<Record<string, any>>(() => !prefill ? EMPTY : { ...EMPTY, ownerEmail: prefill.ownerEmail || '', assetName: prefill.assetName || '', assetType: 'output',
    aiUse: ['assisted', 'generated'].includes(prefill.aiUse) ? prefill.aiUse : 'none', aiGenerator: prefill.generator || '', aiHuman: prefill.humanContribution || '',
    aiPromptSha512: /^[a-f0-9]{128}$/.test(prefill.promptSha512 || '') ? prefill.promptSha512 : '' });
  const [files, setFiles] = useState([]);              // [{ name, path, size, sha512 }]
  const [hashing, setHashing] = useState(null);        // { done, total } while hashing
  const [errors, setErrors] = useState<Record<string, any>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [linkNote, setLinkNote] = useState(null);       // { ok, text } after linking the constancia to its request
  const [issuedFiles, setIssuedFiles] = useState([]);   // the files that were tokenized, kept in memory only (never uploaded)
  const [pdf, setPdf] = useState(null);
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState('');
  const [dragging, setDragging] = useState(false);
  const dialog = useRef(null), alive = useRef(true);
  const reduce = useReducedMotion();

  useEffect(() => () => { alive.current = false; }, []);
  useEffect(() => {
    api('/status').then(({ status, data }) => { if (alive.current && data.ok) setInfo(data); else if (alive.current) setError(status === 403 ? 'Esta sección es solo para el administrador.' : 'No se pudo consultar el estado de la herramienta.'); })
      .catch(() => alive.current && setError('No se pudo consultar el estado de la herramienta.'));
    // Accounts to destine a constancia to (suggestions; the server checks the e-mail again).
    fetch('/api/admin/accounts', { credentials: 'same-origin', cache: 'no-store' }).then(r => r.json()).then(data => { if (alive.current && data.ok) setAccounts(data.accounts.map(a => a.email).filter(Boolean)); }).catch(() => {});
  }, []);

  const missing = info ? Object.entries(info.configured).filter(([, ok]) => !ok).map(([key]) => MISSING[key]) : [];
  const set = (key, value) => { setForm(current => ({ ...current, [key]: value })); setErrors(current => ({ ...current, [key]: undefined })); };
  const root = useMemo(() => (files.length > 1 ? merkleRoot(files.map(f => ({ path: f.path, sha512: f.sha512 }))) : files[0]?.sha512 || ''), [files]);


  const addFiles = useCallback(async list => {
    const picked = [...list];
    if (!picked.length) return;
    setError(''); setErrors(current => ({ ...current, asset: undefined }));
    const total = picked.reduce((sum, f) => sum + f.size, 0);
    let done = 0;
    setHashing({ done: 0, total });
    try {
      const added = [];
      for (const file of picked) {
        let base = done;
        const sha = await (sha512File as (file: File, onProgress?: (bytes: number) => void) => Promise<string>)(file, bytes => alive.current && setHashing({ done: base + bytes, total }));
        done += file.size;
        added.push({ name: file.name, path: file.webkitRelativePath || file.name, size: file.size, sha512: sha, file });
      }
      if (alive.current) setFiles(current => {
        const merged = new Map(current.map(f => [f.path, f]));
        added.forEach(f => merged.set(f.path, f));
        return [...merged.values()];
      });
    } catch { if (alive.current) setError('No se pudo leer uno de los archivos.'); }
    if (alive.current) setHashing(null);
  }, []);

  const submit = async event => {
    event.preventDefault();
    const local: Record<string, any> = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.ownerEmail.trim())) local.ownerEmail = FIELD_ERRORS.ownerEmail;
    if (form.holderName.trim().length < 2) local.holderName = FIELD_ERRORS.holderName;
    if (!form.assetName.trim()) local.assetName = FIELD_ERRORS.assetName;
    if (!form.version.trim()) local.version = FIELD_ERRORS.version;
    if (!form.declaration) local.declaration = FIELD_ERRORS.declaration;
    if (!files.length && !remote) local.asset = FIELD_ERRORS.asset;
    setErrors(local);
    if (Object.keys(local).length) return;
    setBusy(true); setError(''); setResult(null);
    const { aiGenerator, aiPrompt, aiHuman, aiFiles, aiPromptSha512, ...fields } = form;
    // The prompt is hashed here (UTF-8, LF line endings): only its SHA-512 travels and is signed into the constancia.
    const promptText = aiPrompt.replace(/\r\n?/g, '\n');
    const aiProvenance = form.aiUse === 'none' ? undefined : { generator: aiGenerator.trim(), humanContribution: aiHuman.trim(), promptSha512: promptText ? sha512Text(promptText) : aiPromptSha512 };
    // Batch of AI creations: per-file provenance, only for files still in the list and with something declared.
    const aiProvenanceFiles = form.aiUse === 'none' || files.length < 2 ? undefined : files.map(f => {
      const entry = aiFiles[f.path] || {}, text = (entry.prompt || '').replace(/\r\n?/g, '\n');
      return { path: f.path, generator: (entry.generator || '').trim(), humanContribution: (entry.human || '').trim(), promptSha512: text ? sha512Text(text) : '' };
    }).filter(e => e.generator || e.humanContribution || e.promptSha512);
    const asset = !files.length && remote ? { ...(remote.manifest ? { manifest: remote.manifest } : { digest: remote.digest }), ...(remote.aiProvenanceFiles ? { aiProvenanceFiles: remote.aiProvenanceFiles.map(({ promptDigest, ...f }) => f) } : {}) }
      : files.length > 1 ? { manifest: files.map(f => ({ path: f.path, sha512: f.sha512 })) } : { digest: files[0].sha512 };
    const payload = { ...fields, aiProvenance, ...(aiProvenanceFiles?.length ? { aiProvenanceFiles } : {}), ...asset };
    const { status, data } = await api('/seal', { method: 'POST', json: payload });
    if (!alive.current) return;
    setBusy(false);
    if (data.ok) { setIssuedFiles(files); setResult(data); loadPdf(data.number); if (prefill?.requestId) linkToRequest(prefill.requestId, data.number); if (prefill?.sealRequestId) markRequestIssued(prefill.sealRequestId, data.number); return; }
    if (status === 403) { setError('Tu sesión de administrador terminó. Vuelve a entrar al panel.'); return; }
    if (data.fields) setErrors(Object.fromEntries(Object.entries(data.fields).map(([key, value]) => [key, typeof value === 'string' && value ? value : FIELD_ERRORS[key] || 'Revisa este campo.'])));
    setError(data.error || 'No se pudo emitir la constancia.');
  };

  // Issued from a tokenization request: record the constancia number on that request (admin-only action; the
  // server checks the constancia exists and is vigente) so the account sees «Constancia HC-… · Verificar».
  async function linkToRequest(id, number) {
    setLinkNote(null);
    try {
      const response = await fetch('/api/hashcod-tokenization', { method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ action: 'link', id, constancia: number }) });
      const data = await response.json().catch(() => ({}));
      if (!alive.current) return;
      setLinkNote(data.ok ? { ok: true, text: `Vinculada a la solicitud ${id.slice(0, 8)}: la cuenta la verá en «Proceso de tus solicitudes».` }
        : { ok: false, text: `La constancia se emitió, pero no se pudo vincular a la solicitud: ${data.error || 'inténtalo de nuevo desde la lista'}.` });
    } catch { if (alive.current) setLinkNote({ ok: false, text: 'La constancia se emitió, pero no se pudo vincular a la solicitud (sin conexión).' }); }
  }

  // Issued from an account's self-service request: close it in the queue (the server checks the constancia commits to its hash).
  async function markRequestIssued(id, number) {
    const { data } = await api('/requests', { method: 'POST', json: { action: 'issued', id, number } });
    if (alive.current) setLinkNote(data.ok ? { ok: true, text: 'Solicitud de la cuenta marcada como emitida: la verá en «Mis constancias».' } : { ok: false, text: `La constancia se emitió, pero la solicitud no se cerró: ${data.error || 'inténtalo desde Solicitudes'}.` });
  }
  // «Emitir» from the queue: fill the form with what the account sent; the constancia is issued over its hash.
  const issueRequest = request => {
    const p = request.payload || {};
    setForm({ ...EMPTY, ownerEmail: request.ownerEmail, holderType: p.holderType || 'persona_fisica', holderName: p.holderName || '', holderDid: p.holderDid || '',
      assetName: p.assetName || '', assetType: p.assetType || 'output', version: p.version || '', description: p.description || '', license: p.license || '',
      aiUse: p.aiUse || 'none', aiGenerator: p.aiProvenance?.generator || '', aiHuman: p.aiProvenance?.humanContribution || '',
      aiPromptSha512: p.aiProvenance?.promptDigest?.value || '', visibility: p.visibility || 'public' });
    setFiles([]); setErrors({}); setError(''); setResult(null);
    // stored provenance carries promptDigest {alg, value}; the issuing input takes promptSha512 (else the prompt digests would be lost)
    const perFile = Array.isArray(p.aiProvenanceFiles) ? p.aiProvenanceFiles.map(f => ({ path: f.path, generator: f.generator || '', humanContribution: f.humanContribution || '', promptSha512: f.promptDigest?.value || f.promptSha512 || '', promptDigest: f.promptDigest })) : null;
    setRemote({ digest: p.digest, manifest: p.manifest || null, aiProvenanceFiles: perFile });
    setPrefill({ sealRequestId: request.id, assetName: p.assetName || '', ownerEmail: request.ownerEmail, fromAccount: true });
    setTab('issue');
  };

  async function loadPdf(number) {
    setPdf(null);
    try {
      const response = await fetch(`${API}/file/${number}.pdf?inline=1`, { credentials: 'same-origin' });
      if (response.ok && alive.current) setPdf(await response.blob());
    } catch { /* the download buttons still work */ }
  }
  const download = number => ext => {
    const link = document.createElement('a');
    link.href = `${API}/file/${number}.${ext}`; link.download = '';
    document.body.appendChild(link); link.click(); link.remove();
  };
  const reset = () => { setLinkNote(null); setRemote(null); setPrefill(null); setIssuedFiles([]); setResult(null); setPdf(null); setForm(EMPTY); setFiles([]); setErrors({}); setError(''); };

  const loadList = useCallback(async (retries = 2) => {
    const { status, data } = await api('/list');
    if (!alive.current) return;
    if (status === 403) { setError('Tu sesión de administrador terminó. Vuelve a entrar al panel.'); return; }
    if (status === 429 && retries > 0) { setTimeout(() => alive.current && loadList(retries - 1), 6000); return; } // platform rate limit: try again shortly
    if (data.ok) setItems(data.items);
  }, []);
  useEffect(() => { if (tab === 'list') loadList(); }, [tab, loadList]);
  const assign = async event => {
    event.preventDefault();
    const { number, email } = assigning;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setAssigning(a => ({ ...a, error: FIELD_ERRORS.ownerEmail })); return; }
    const { data } = await api('/assign', { method: 'POST', json: { number, ownerEmail: email.trim() } });
    if (!alive.current) return;
    if (!data.ok) { setAssigning(a => ({ ...a, error: data.error || 'No se pudo asignar.' })); return; }
    setAssigning({ number: '', email: '', error: '' });
    setItems(current => current.map(item => item.number === number ? { ...item, owner_email: data.ownerEmail } : item));
  };
  const revoke = async number => {
    const reason = window.prompt(`Motivo de la revocación de ${number}:`);
    if (!reason) return;
    const { status, data } = await api('/revoke', { method: 'POST', json: { number, reason } });
    if (!data.ok) setError(status === 429 ? 'Demasiadas solicitudes seguidas. Espera unos segundos e inténtalo de nuevo.' : data.error || 'No se pudo revocar.');
    else setError('');
    loadList();
  };

  return <motion.section ref={dialog} id="d5SealTool" className="htk-shell htk-shell--wide htk-shell--inline hpx hst hst--admin" aria-labelledby="hst-title"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: .985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: reduce ? 0 : .2 }}
      >
      <header className="htk-header">
        <div className="htk-title-group"><span className="htk-mark"><SealIcon /></span>
          <div><span className="htk-eyebrow">Hashcod · PSOT · Solo administrador</span><h2 id="hst-title">Sellado y fabricación de constancias</h2></div></div>
      </header>
      {error && <p className="htk-error" role="alert">{error}</p>}

      {!info && !error && <p className="htk-muted hst-pad" role="status">Cargando…</p>}


      {info && <>
        <div className="hst-tabs" role="tablist" aria-label="Constancias">
          <button type="button" role="tab" aria-selected={tab === 'issue'} onClick={() => setTab('issue')}>Emitir constancia</button>
          <button type="button" role="tab" aria-selected={tab === 'list'} onClick={() => setTab('list')}>Emitidas</button>
          <button type="button" role="tab" aria-selected={tab === 'requests'} onClick={() => setTab('requests')}>Solicitudes</button>
          <button type="button" role="tab" aria-selected={tab === 'integrations'} onClick={() => setTab('integrations')}>Integraciones</button>
          <button type="button" role="tab" aria-selected={tab === 'wallet'} onClick={() => setTab('wallet')}>Red y billetera HSC</button>
          <button type="button" role="tab" aria-selected={tab === 'summary'} onClick={() => setTab('summary')}>Resumen</button>
        </div>

        {tab === 'issue' && !result && <form className="hst-body" onSubmit={submit} noValidate>
          {missing.length > 0 && <p className="htk-notice" role="status">El servidor aún no puede emitir: falta {missing.join('; ')}.</p>}
          <fieldset className="hst-grid" disabled={busy || !!hashing}>
            <legend>Cuenta destinataria</legend>
            <Field label="Correo de la cuenta *" error={errors.ownerEmail} hint="La constancia aparecerá aprobada solo en «Mis constancias» de esa cuenta." wide>
              <input data-autofocus type="email" list="hst-accounts" autoComplete="off" maxLength={254} placeholder="cliente@empresa.com" value={form.ownerEmail} onChange={e => set('ownerEmail', e.target.value)} />
              <datalist id="hst-accounts">{accounts.slice(0, 500).map(email => <option key={email} value={email} />)}</datalist></Field>
          </fieldset>
          {prefill && !prefill.fromAccount && form.assetName === prefill.assetName && <p className="htk-notice hst-prefill" role="status">Datos traídos de la solicitud de tokenización <b>{prefill.requestId?.slice(0, 8)}</b> ({prefill.assetName}). Elige el archivo para calcular su hash y revisa el titular antes de emitir.</p>}
          {prefill?.fromAccount && <p className="htk-notice hst-prefill" role="status">Solicitud de la cuenta <b>{prefill.ownerEmail}</b> ({prefill.assetName}). Revisa los datos: la constancia se emitirá sobre la huella que envió la cuenta.</p>}
          <fieldset className="hst-grid" disabled={busy || !!hashing}>
            <legend>Titular</legend>
            <Field label="Tipo de titular"><select value={form.holderType} onChange={e => set('holderType', e.target.value)}>{Object.entries(HOLDER_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="Nombre o razón social *" error={errors.holderName}><input maxLength={200} value={form.holderName} onChange={e => set('holderName', e.target.value)} /></Field>
            <Field label="Cédula / RNC" error={errors.taxId} hint="Se guarda cifrada en la base de datos. No se imprime en la constancia."><input maxLength={20} inputMode="numeric" autoComplete="off" value={form.taxId} onChange={e => set('taxId', e.target.value)} /></Field>
            <Field label="DID del titular (opcional)" error={errors.holderDid} hint="did:web para empresas, did:key para personas."><input maxLength={200} placeholder="did:web:empresa.do" value={form.holderDid} onChange={e => set('holderDid', e.target.value)} /></Field>
          </fieldset>
          <fieldset className="hst-grid" disabled={busy || !!hashing}>
            <legend>Activo</legend>
            <Field label="Nombre del activo *" error={errors.assetName}><input maxLength={200} value={form.assetName} onChange={e => set('assetName', e.target.value)} /></Field>
            <Field label="Tipo de activo"><select value={form.assetType} onChange={e => set('assetType', e.target.value)}>{Object.entries<any>(info.assetTypes).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="Versión *" error={errors.version}><input maxLength={60} value={form.version} onChange={e => set('version', e.target.value)} /></Field>
            <Field label="Licencia (opcional)"><input maxLength={80} value={form.license} onChange={e => set('license', e.target.value)} /></Field>
            <Field label="Descripción breve (opcional, va en el anexo)" wide><textarea rows={2} maxLength={500} value={form.description} onChange={e => set('description', e.target.value)} /></Field>
          </fieldset>
          <fieldset className="hst-grid" disabled={busy || !!hashing}>
            <legend>Archivo(s) del activo</legend>
            <div className={`hst-drop hst-field--wide${dragging ? ' hst-drop--over' : ''}`} tabIndex={0}
              onDragOver={e => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
              onDrop={e => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); }}>
              <label><input type="file" multiple onChange={e => { addFiles(e.target.files); e.target.value = ''; }} />
                <strong>Elige o arrastra el/los archivo(s)</strong>
                <small>El hash se calcula aquí, en tu navegador: el archivo nunca se sube al servidor. Varios archivos forman un árbol Merkle.</small></label>
            </div>
            {hashing && <div className="hst-field--wide"><Progress value={Math.round(hashing.done * 100 / Math.max(1, hashing.total))} aria-label="Calculando hash" /><small>Calculando SHA-512… {size(hashing.done)} de {size(hashing.total)}</small></div>}
            {errors.asset && <em className="hst-field--wide" role="alert">{errors.asset}</em>}
            {files.length > 0 && <ul className="hst-files hst-field--wide">
              {files.map(f => <li key={f.path}><span>{f.path}</span><small>{size(f.size)}</small><code>{f.sha512.slice(0, 20)}…</code>
                <button type="button" aria-label={`Quitar ${f.path}`} onClick={() => setFiles(current => current.filter(x => x.path !== f.path))}>×</button></li>)}
            </ul>}
            {files.length > 0 && <div className="hst-previews hst-field--wide" aria-label="Archivos seleccionados">{files.slice(0, 6).map(f => <FilePreview key={f.path} entry={f} />)}{files.length > 6 && <small className="htk-muted">+ {files.length - 6} archivo(s) más en la lista.</small>}</div>}
            {root && <p className="hst-root hst-field--wide"><b>{files.length > 1 ? 'Raíz Merkle (SHA-512)' : 'Hash del activo (SHA-512)'}</b><code>{root}</code></p>}
            {!files.length && remote && <p className="hst-root hst-root--remote hst-field--wide" role="status"><b>{remote.manifest ? `Raíz Merkle enviada por la cuenta (${remote.manifest.length} archivos)` : 'Huella SHA-512 enviada por la cuenta'}</b>
              <code>{remote.digest}</code><small>El archivo nunca se subió. Si eliges aquí el archivo, se usará su huella en lugar de esta.</small></p>}
            {!files.length && remote?.aiProvenanceFiles?.length > 0 && <div className="hst-remote-ai hst-field--wide" role="group" aria-label="Procedencia por archivo enviada por la cuenta">
              <b>Procedencia por archivo enviada por la cuenta ({remote.aiProvenanceFiles.length} de {remote.manifest?.length || 0})</b>
              <ul>{remote.aiProvenanceFiles.map(f => <li key={f.path}><span title={f.path}>{f.path}</span><small>{[f.generator, f.humanContribution, f.promptDigest?.value && `prompt ${f.promptDigest.value.slice(0, 12)}…`].filter(Boolean).join(' · ')}</small></li>)}</ul>
              <small>Se firmará tal cual dentro de la constancia.</small></div>}
          </fieldset>
          <fieldset className="hst-grid" disabled={busy || !!hashing}>
            <legend>Declaración</legend>
            <Field label="Uso de IA en la creación"><select value={form.aiUse} onChange={e => set('aiUse', e.target.value)}>{Object.entries<any>(info.aiUse).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            {form.aiUse !== 'none' && <div className="hst-ai hst-field--wide" role="group" aria-label="Procedencia de IA">
              <p className="hst-ai__lead"><b>Procedencia de IA (opcional)</b><small>Va firmada dentro de la constancia y se muestra en la página pública si es pública. El prompt no se envía: solo su huella SHA-512, calculada aquí.</small></p>
              <Field label="Modelo o herramienta" error={errors.aiGenerator}><input maxLength={120} placeholder="p. ej. modelo de lenguaje, generador de imágenes" value={form.aiGenerator} onChange={e => set('aiGenerator', e.target.value)} /></Field>
              <Field label="Aporte humano" error={errors.aiHuman}><input maxLength={500} placeholder="p. ej. edición, selección, composición final" value={form.aiHuman} onChange={e => set('aiHuman', e.target.value)} /></Field>
              {form.aiPromptSha512 && !form.aiPrompt ? <p className="hst-ai__digest hst-field--wide" role="status"><b>Huella del prompt (de la solicitud)</b><code>{form.aiPromptSha512.slice(0, 48)}…</code>
                <button type="button" className="htk-button" onClick={() => set('aiPromptSha512', '')}>Quitar</button></p> :
              <Field label="Prompt (se guarda solo su huella)" error={errors.aiPrompt} hint={form.aiPrompt ? `SHA-512 ${sha512Text(form.aiPrompt.replace(/\r\n?/g, '\n')).slice(0, 32)}…` : 'Quien tenga el prompt podrá comprobarlo en la página de verificación.'} wide><textarea rows={3} value={form.aiPrompt} onChange={e => set('aiPrompt', e.target.value)} /></Field>}
              {files.length > 1 && <details className="hst-ai__files hst-field--wide">
                <summary>Procedencia por archivo del lote <small>({Object.values<any>(form.aiFiles).filter(v => v.generator || v.human || v.prompt).length} de {files.length} con datos)</small></summary>
                {errors.aiFiles && <em role="alert">{errors.aiFiles}</em>}
                <ul>{files.map(f => {
                  const entry = form.aiFiles[f.path] || {};
                  const put = (key, value) => set('aiFiles', { ...form.aiFiles, [f.path]: { ...entry, [key]: value } });
                  return <li key={f.path}><b title={f.path}>{f.path}</b>
                    <input aria-label={`Modelo o herramienta de ${f.path}`} maxLength={120} placeholder="Modelo o herramienta" value={entry.generator || ''} onChange={e => put('generator', e.target.value)} />
                    <input aria-label={`Aporte humano en ${f.path}`} maxLength={500} placeholder="Aporte humano" value={entry.human || ''} onChange={e => put('human', e.target.value)} />
                    <textarea aria-label={`Prompt de ${f.path}`} rows={1} placeholder="Prompt (solo se guarda su huella)" value={entry.prompt || ''} onChange={e => put('prompt', e.target.value)} /></li>;
                })}</ul>
              </details>}
            </div>}
            <Field label="Visibilidad en la página de verificación"><select value={form.visibility} onChange={e => set('visibility', e.target.value)}><option value="public">Pública</option><option value="private">Privada</option></select></Field>
            <label className="hst-check hst-field--wide"><Checkbox checked={form.declaration} onCheckedChange={value => set('declaration', value === true)} aria-label="Declaración de autoría" />
              <span><b>Declaración de autoría *</b><br />{info.declaration}</span></label>
            {errors.declaration && <em className="hst-field--wide" role="alert">{errors.declaration}</em>}
          </fieldset>
          <Accordion type="single" collapsible value={open} onValueChange={setOpen} className="hpx-results">
            <AccordionItem value="generated">
              <AccordionTrigger showArrow>Lo que genera la herramienta (no editable)</AccordionTrigger>
              <AccordionContent keepRendered={false}><ul className="hst-generated">{GENERATED.map(item => <li key={item}>{item}</li>)}</ul>
                <p className="htk-muted">Emisor: {info.issuerDid}#{info.keyId} · plantilla {info.template}</p>
                <p className="htk-muted">{info.autoKey ? 'Llave del emisor creada automáticamente por la plataforma.' : 'Llave del emisor tomada de la configuración del servidor.'} Copia externa de las constancias: <b>{info.mirror ? 'activa (se restauran solas si el servidor se reinicia)' : 'no configurada: depende del volumen del servidor'}</b>.</p></AccordionContent>
            </AccordionItem>
          </Accordion>
          <div className="hst-actions"><button type="submit" className="htk-button htk-button--primary" disabled={busy || !!hashing}>{busy ? 'Firmando y sellando…' : 'Emitir constancia'}</button></div>
        </form>}

        {tab === 'issue' && result && <div className="hst-body">
          <p className="htk-notice" role="status">HSC / PSOT <b>{result.number}</b> emitido, vigente y destinado a <b>{result.ownerEmail}</b>: ya aparece en «Mis constancias» de esa cuenta.</p>
          {linkNote && <p className={`htk-notice${linkNote.ok ? '' : ' htk-notice--warn'}`} role="status" data-link={linkNote.ok ? 'ok' : 'failed'}>{linkNote.text}</p>}
          <dl className="hst-result">
            <dt>Sello temporal (UTC)</dt><dd>{result.genTimeUtc}</dd><dt>Hora AST</dt><dd>{result.genTimeAst}</dd>
            <dt>{result.merkleRoot ? 'Raíz Merkle' : 'Hash del activo'}</dt><dd className="hst-mono">{result.digest}</dd>
            <dt>Huella de la constancia</dt><dd className="hst-mono">{result.fingerprint}</dd>
            <dt>Emisor (DID)</dt><dd className="hst-mono">{info.issuerDid}#{info.keyId}<br /><a href={`/.well-known/did.json`} target="_blank" rel="noreferrer">{info.didUrl}</a></dd>
            <dt>Verificación</dt><dd><a href={result.verifyUrl.replace(/^https:\/\/[^/]+/, '')} target="_blank" rel="noreferrer">{result.verifyUrl}</a></dd>
          </dl>
          {!info.didHostMatches && <p className="htk-error" role="alert">El DID del emisor es <b>{info.issuerDid}</b>, que no coincide con este sitio: no se resolverá por HTTPS desde aquí. Define <code>HASHCOD_SEAL_DOMAIN</code> con el dominio público de la plataforma.</p>}
          {issuedFiles.length > 0 && <section aria-label="Archivo tokenizado"><h3 className="hst-h">Archivo tokenizado</h3><div className="hst-previews">{issuedFiles.slice(0, 6).map(f => <FilePreview key={f.path} entry={f} />)}</div>
            <small className="htk-muted">Se muestra desde tu navegador: el archivo nunca se subió. La constancia guarda solo su huella SHA-512.</small></section>}
          <div className="hst-actions"><button type="button" className="htk-button htk-button--primary" onClick={() => download(result.number)('pdf')}>Descargar PDF</button>
            <button type="button" className="htk-button" onClick={() => download(result.number)('cod')}>Descargar .cod</button>
            <button type="button" className="htk-button" onClick={reset}>Nueva constancia</button></div>
          <div className="hst-sheet">{pdf ? <PdfPreview blob={pdf} /> : <p className="htk-muted" role="status">Preparando la vista previa…</p>}</div>
        </div>}

        {tab === 'requests' && <SealRequestsQueue onIssue={issueRequest} />}
        {tab === 'integrations' && <SealIntegrations />}
        {tab === 'wallet' && <HscWallet />}
        {tab === 'summary' && <SealSummary />}
        {tab === 'list' && <div className="hst-body">
          {items.length === 0 ? <p className="htk-muted" role="status">Aún no hay constancias emitidas.</p> : <ul className="hst-list">
            {items.map(item => <li key={item.number}>
              <div><b>{item.number}</b> <span className={`hst-badge hst-badge--${item.status}`}>{item.status}</span><br />{item.asset_name} · v{item.version} · {item.holder_name}<br /><small>{item.tsa_gen_time} · {item.visibility === 'public' ? 'pública' : 'privada'}</small>
                <span className={`hst-owner${item.owner_email ? '' : ' hst-owner--none'}`}>{item.owner_email ? <>Cuenta: <b>{item.owner_email}</b></> : 'Sin cuenta asignada'}</span>
                {assigning.number === item.number && <form className="hst-assign" onSubmit={assign} noValidate>
                  <input type="email" list="hst-accounts" autoFocus aria-label={`Cuenta para ${item.number}`} placeholder="correo de la cuenta" value={assigning.email} onChange={e => setAssigning(a => ({ ...a, email: e.target.value, error: '' }))} />
                  <button type="submit" className="htk-button htk-button--primary">Guardar</button><button type="button" className="htk-button" onClick={() => setAssigning({ number: '', email: '', error: '' })}>Cancelar</button>
                  {assigning.error && <em role="alert">{assigning.error}</em>}</form>}</div>
              <div className="hst-actions"><button type="button" className="htk-button" onClick={() => setAssigning({ number: item.number, email: item.owner_email || '', error: '' })}>{item.owner_email ? 'Cambiar cuenta' : 'Asignar cuenta'}</button>
                <button type="button" className="htk-button" onClick={() => download(item.number)('pdf')}>PDF</button>
                <button type="button" className="htk-button" onClick={() => download(item.number)('cod')}>.cod</button>
                {item.visibility === 'public' && <a className="htk-button" href={'/api/constancia/public/hsc/' + item.number} download={item.number + '.hsc.json'}>Descargar HSC</a>}
                {item.status === 'vigente' && <button type="button" className="htk-button" onClick={() => revoke(item.number)}>Revocar</button>}</div>
            </li>)}
          </ul>}
        </div>}
      </>}
      <footer className="htk-footer"><span className="htk-muted">Credencial W3C firmada (Ed25519) con sello de tiempo RFC 3161. Verificable en línea y con <code>hcod verify</code>.</span></footer>
    </motion.section>;
}
