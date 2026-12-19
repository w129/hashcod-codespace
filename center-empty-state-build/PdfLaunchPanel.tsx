import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import './pdf-launch-panel.css';

const API = '/api/pdf-launch';
const HOST = 'https://docs.p.hashcodcodespace.dev';
const HOSTED = ['hashcodcodespace.dev', 'www.hashcodcodespace.dev'];

export function pdfLaunchSlug(name) {
  const slug = String(name || '').replace(/\.pdf$/i, '').normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '').slice(0, 64).replace(/-+$/g, '');
  return slug.length >= 3 ? slug : slug ? `pdf-${slug}` : 'documento';
}

export function pdfLaunchUrl(publication) {
  if (!publication || typeof publication.url !== 'string') return '';
  try {
    const url = new URL(publication.url);
    if (url.origin !== HOST || !/^\/d\/[a-f0-9]{32}\/[a-z0-9-]{3,64}\.pdf$/.test(url.pathname) || url.search || url.hash || url.username || url.password) return '';
    return url.href;
  } catch { return ''; }
}

async function callPdfLaunch(body: FormData | null, signal?: AbortSignal) {
  const response = await fetch(API, {
    method: body ? 'POST' : 'GET', body, signal, credentials: 'same-origin', cache: 'no-store',
    headers: { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' },
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) throw new Error(data?.error || 'No se pudo acceder a PDF Launch. Revisa tu sesión e inténtalo de nuevo.');
  return data;
}

function PublicationCard({ publication, busy, onRevoke }) {
  const [confirm, setConfirm] = useState(false);
  const [qr, setQr] = useState('');
  const [message, setMessage] = useState('');
  const url = pdfLaunchUrl(publication);
  const expired = Number(publication.expiresAt) <= Date.now() / 1000;
  const active = publication.status === 'active' && !expired;
  const expires = new Date(Number(publication.expiresAt) * 1000);

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); setMessage('Copiado.'); }
    catch { setMessage('Selecciona y copia el texto manualmente.'); }
  }
  async function showQr() {
    if (qr) { setQr(''); return; }
    try { setQr(await QRCode.toDataURL(url, { width: 160, margin: 2, errorCorrectionLevel: 'M' })); }
    catch { setMessage('No se pudo generar el código QR.'); }
  }

  return <article className="hpl-card">
    <div className="hpl-card-heading"><strong>{publication.name || publication.slug}</strong><span className="hpl-badge">{active ? 'Publicado' : publication.status === 'revoked' ? 'Revocado' : 'Expirado'}</span></div>
    <small>{publication.visibility === 'password' ? 'Con contraseña' : 'Cualquiera con el enlace'} · {Number.isFinite(expires.getTime()) ? expires.toLocaleString() : '—'}</small>
    {url && active && <>
      <a className="hpl-url" href={url} target="_blank" rel="noopener noreferrer">{url}</a>
      <div className="hpl-card-actions">
        <button type="button" onClick={() => copy(url)}>Copiar enlace</button>
        <button type="button" aria-expanded={Boolean(qr)} onClick={showQr}>Código QR</button>
        {publication.download && <a className="hpl-download" href={`${url}?download=1`} target="_blank" rel="noopener noreferrer">Descargar</a>}
        <button type="button" disabled={busy} onClick={() => setConfirm(value => !value)}>Revocar</button>
      </div>
      {qr && <img src={qr} width="160" height="160" alt="Código QR del enlace al PDF" />}
      {confirm && <div className="hpl-confirm"><p>El enlace dejará de funcionar. El PDF de Files seguirá guardado.</p><button type="button" className="hpl-primary" disabled={busy} onClick={() => onRevoke(publication.id)}>Confirmar revocación</button> <button type="button" onClick={() => setConfirm(false)}>Cancelar</button></div>}
    </>}
    {publication.sha256 && <details><summary>Huella SHA-256</summary><code>{publication.sha256}</code><button type="button" onClick={() => copy(publication.sha256)}>Copiar huella</button></details>}
    {message && <small role="status">{message}</small>}
  </article>;
}

export default function PdfLaunchPanel({ files, onClose }) {
  const [selected, setSelected] = useState(files[0]?.name || '');
  const [slug, setSlug] = useState(pdfLaunchSlug(files[0]?.name));
  const [visibility, setVisibility] = useState('link');
  const [password, setPassword] = useState('');
  const [expiresIn, setExpiresIn] = useState('168');
  const [download, setDownload] = useState(true);
  const [consent, setConsent] = useState(false);
  const [publications, setPublications] = useState(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [refresh, setRefresh] = useState(0);
  const title = useRef(null);
  const hosted = HOSTED.includes(window.location.hostname);
  const file = files.find(item => item.name === selected);
  const validSlug = /^[a-z0-9](?:[a-z0-9-]{1,62}[a-z0-9])$/.test(slug) && !slug.includes('--');

  useEffect(() => { title.current?.focus(); }, []);
  useEffect(() => {
    if (!files.some(item => item.name === selected) && files[0]) {
      setSelected(files[0].name); setSlug(pdfLaunchSlug(files[0].name)); setConsent(false);
    }
  }, [files, selected]);
  useEffect(() => {
    if (!hosted) return;
    const controller = new AbortController();
    callPdfLaunch(null, controller.signal).then(data => setPublications(data.publications))
      .catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [hosted, refresh]);

  async function create(event) {
    event.preventDefault();
    if (!hosted || !file || !validSlug || !consent || working || (visibility === 'password' && password.length < 8)) return;
    setWorking(true); setError(''); setNotice('');
    const body = new FormData();
    for (const [key, value] of Object.entries({ action: 'create', confirm: '1', slug, visibility, password: visibility === 'password' ? password : '', expiresIn, download: download ? '1' : '0' })) body.append(key, value);
    body.append('file', file, file.name);
    try {
      const data = await callPdfLaunch(body);
      if (!pdfLaunchUrl(data.publication)) throw new Error('La publicación se procesó, pero no se recibió un enlace válido. Actualiza la lista.');
      setPublications(items => [data.publication, ...(items || []).filter(item => item.id !== data.publication.id)]);
      setPassword(''); setConsent(false); setNotice('PDF publicado. Ya puedes compartir el enlace.'); setRefresh(value => value + 1);
    } catch (err) { setError(err.message); } finally { setWorking(false); }
  }

  async function revoke(id) {
    if (working) return;
    setWorking(true); setError(''); setNotice('');
    const body = new FormData(); body.append('action', 'revoke'); body.append('id', id);
    try {
      const data = await callPdfLaunch(body);
      setPublications(items => (items || []).map(item => item.id === id ? data.publication : item));
      setNotice('Publicación revocada.'); setRefresh(value => value + 1);
    } catch (err) { setError(err.message); } finally { setWorking(false); }
  }

  return <section className="hpl-panel" aria-labelledby="hpl-title">
    <div className="hpl-top"><div><h2 id="hpl-title" tabIndex={-1} ref={title}>Hashcod PDF Launch</h2><p>Publica una copia de tu PDF guardado. Nada se comparte sin tu confirmación.</p></div><button type="button" onClick={onClose}>Volver al editor</button></div>
    {!hosted && <p className="hpl-notice">La publicación web requiere la <a href="https://hashcodcodespace.dev/" target="_blank" rel="noopener noreferrer">plataforma en línea</a>. Puedes continuar editando y guardando en Files.</p>}
    {error && <p className="hpl-error" role="alert">{error}</p>}
    {notice && <p className="hpl-notice" role="status">{notice}</p>}
    <div className="hpl-grid">
      <form className="hpl-form" onSubmit={create}>
        <h3>Publicar PDF</h3>
        {!files.length && <p className="hpl-notice">Primero guarda un PDF desde Stirling en Files. Luego vuelve aquí para publicarlo.</p>}
        <fieldset disabled={!hosted || !files.length || working}>
          <label>Documento guardado<select value={selected} onChange={event => { setSelected(event.target.value); setSlug(pdfLaunchSlug(event.target.value)); setConsent(false); }}><option value="" disabled>Selecciona un PDF</option>{files.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}</select></label>
          <label>Nombre de URL<input value={slug} maxLength={64} minLength={3} pattern="[a-z0-9][a-z0-9\-]{1,62}[a-z0-9]" onChange={event => setSlug(event.target.value.toLowerCase())} required /></label>
          <small>3–64 letras minúsculas, números o guiones simples. Se añadirá un identificador único a la dirección.</small>
          <label>Visibilidad<select value={visibility} onChange={event => { setVisibility(event.target.value); setPassword(''); setConsent(false); }}><option value="link">Cualquiera con el enlace</option><option value="password">Protegido por contraseña</option></select></label>
          {visibility === 'password' && <label>Contraseña<input type="password" minLength={8} maxLength={128} autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} required /></label>}
          <label>Caducidad<select value={expiresIn} onChange={event => setExpiresIn(event.target.value)}><option value="24">24 horas</option><option value="168">7 días</option><option value="720">30 días</option></select></label>
          <label className="hpl-check"><input type="checkbox" checked={download} onChange={event => setDownload(event.target.checked)} /> Mostrar opción de descarga</label>
          {!download && <small>Oculta la opción de descarga, pero no impide que un lector guarde una copia.</small>}
          <label className="hpl-check"><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} required /> Confirmo que deseo publicar una copia de este documento.</label>
          <button className="hpl-primary" type="submit" disabled={!file || !validSlug || !consent || working}>{working ? 'Procesando…' : 'Publicar PDF'}</button>
        </fieldset>
      </form>
      <section className="hpl-list" aria-label="Mis publicaciones"><div className="hpl-list-heading"><h3>Mis publicaciones</h3><button type="button" disabled={!hosted || working} onClick={() => { setError(''); setRefresh(value => value + 1); }}>Actualizar</button></div>
        {hosted && publications === null && !error && <p role="status">Cargando publicaciones…</p>}
        {publications?.length === 0 && <p>Aún no has publicado documentos.</p>}
        {(publications || []).map(publication => <PublicationCard key={publication.id} publication={publication} busy={working} onRevoke={revoke} />)}
      </section>
    </div>
  </section>;
}
