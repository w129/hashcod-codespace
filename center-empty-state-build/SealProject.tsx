import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Progress } from './animate-ui/progress-radix';
import { sha512File } from './seal-hash';
import SealServerLink from './SealServerLink';

declare module 'react' {
  interface InputHTMLAttributes<T> {
    directory?: string;
  }
}

// «Publicar proyecto» (mode A, docs/PROYECTOS-TOKENIZADOS-ALOJADOS.md step 4): the owner of a vigente constancia hosts
// exactly the files it registers at https://<slug>.p.<domain>. Every file is hashed HERE first (SHA-512, the file is
// compared with what the constancia registers before a single byte is sent); the server checks it again.
// Patterns adapted from Watermelon UI (file-upload rows with per-file state and progress, inline destructive confirm)
// and Beautiful UI (status pill + URL preview), on the .htk-shell / .hst tokens; Spanish copy, reduced motion respected.
const API = '/api/constancia/mine/projects';
const RESERVED = ['www', 'api', 'admin', 'app', 'apps', 'mail', 'static', 'cdn', 'p', 'verify', 'hashcod', 'constancias', 'status', 'docs'];
const size = n => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1e9 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1e9).toFixed(n < 1e10 ? 1 : 0)} GB`);

/** Same rules as constanciaProjectSlugError() on the server, for live feedback. */
export function slugError(slug) {
  if (!slug) return 'Escribe un nombre para la dirección.';
  if (!/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/.test(slug) || slug.includes('--')) return 'Usa de 3 a 40 letras minúsculas, números o guiones (sin empezar ni terminar en guion).';
  if (RESERVED.includes(slug) || /^s\d+$/.test(slug) || slug.startsWith('xn--')) return 'Ese nombre está reservado.';
  return '';
}
const suggestSlug = text => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/-{2,}/g, '-').slice(0, 40).replace(/-+$/, '');

async function call(json) {
  // the platform's per-visitor request limit (429) answers with Retry-After: wait and try again (at most twice more)
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(API, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(json) }).catch(() => null);
    if (response && response.status === 429 && attempt < 2) { await new Promise(r => setTimeout(r, Math.min(30, Math.max(2, Number(response.headers.get('Retry-After')) || 10)) * 1000)); continue; }
    const data = response ? await response.json().catch(() => ({})) : {};
    return { status: response ? response.status : 0, data };
  }
}

function upload(number: any, path: string, file: File, onProgress: (progress: number) => void) {
  return new Promise<{ status: number; data: any; retryAfter?: number }>(resolve => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API}/file?number=${encodeURIComponent(number)}&path=${encodeURIComponent(path)}`);
    xhr.withCredentials = true;
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = event => { if (event.lengthComputable) onProgress(event.loaded / event.total); };
    xhr.onload = () => { let data = {}; try { data = JSON.parse(xhr.responseText); } catch { /* not JSON */ } resolve({ status: xhr.status, data, retryAfter: Number(xhr.getResponseHeader('Retry-After')) || 0 }); };
    xhr.onerror = () => resolve({ status: 0, data: {} });
    xhr.send(file);
  });
}

const STATE_TEXT = { hashing: 'Comprobando…', match: 'Coincide', uploading: 'Subiendo…', waiting: 'En espera…', done: 'Subido', mismatch: 'No es el de la constancia', toolarge: 'Demasiado grande', error: 'Error' };

/** One constancia's project: create it, upload its verified files, publish, unpublish, delete. */
export default function SealProject({ item, project, domain, limits, ready = true, onBack, onChange }) {
  const reduce = useReducedMotion();
  const [slug, setSlug] = useState(() => suggestSlug(item.asset_name));
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState('');            // 'create' | 'publish' | 'unpublish' | 'delete' | 'upload'
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [rows, setRows] = useState([]);           // local files: { key, name, path, size, state, progress, error }
  const [over, setOver] = useState(false);
  const filesInput = useRef(null), folderInput = useRef(null), root = useRef(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  useEffect(() => { root.current?.querySelector('[data-autofocus]')?.focus(); }, [!!project]);

  const committed = project?.committed || [];
  const single = committed.length === 1 && committed[0].path === null;
  const uploaded = useMemo(() => new Map((project?.files || []).map(f => [f.path, f])), [project]);
  const problem = slugError(slug);
  const host = `${slug || 'tu-proyecto'}.${domain || 'p.hashcodcodespace.dev'}`;
  const patch = (key, change) => setRows(list => list.map(r => (r.key === key ? { ...r, ...change } : r)));

  async function create(event) {
    event.preventDefault(); setTouched(true);
    if (problem) return;
    setBusy('create'); setError('');
    const { data } = await call({ action: 'create', number: item.number, slug });
    if (!alive.current) return;
    setBusy('');
    if (!data.ok) { setError(data.error || 'No se pudo crear el proyecto. Inténtalo de nuevo.'); return; }
    setNotice('Proyecto creado. Ahora sube sus archivos.');
    onChange(data.project);
  }

  async function act(action) {
    setBusy(action); setError(''); setNotice('');
    const { data } = await call({ action, number: item.number });
    if (!alive.current) return;
    setBusy(''); setConfirmDelete(false);
    if (!data.ok) { setError(data.error || 'No se pudo completar la acción.'); return; }
    setNotice(action === 'publish' ? 'Publicado. Ya se puede ver en su dirección.' : action === 'unpublish' ? 'Retirado: el proyecto ya no se muestra.' : 'Proyecto eliminado.');
    onChange(data.project, action);
  }

  /** Where a local file goes: the registered path whose SHA-512 it has (preferring one that matches its name), or null. */
  function placeFor(file, sha, taken) {
    if (single) return committed[0].sha512 === sha ? ((project.files[0]?.path) || file.name) : null;
    const relative = (file.webkitRelativePath || file.name).split('/');
    const names = [relative.join('/'), relative.slice(1).join('/'), file.name].filter(Boolean);
    const candidates = committed.filter(c => c.sha512 === sha).map(c => c.path);
    return candidates.find(p => names.includes(p)) || candidates.find(p => !uploaded.has(p) && !taken.has(p)) || candidates[0] || null;
  }

  async function addFiles(list) {
    const files = [...list].filter(f => f.size >= 0);
    if (!files.length || !project) return;
    setError(''); setNotice('');
    const batch = files.map((f, i) => ({ key: `${Date.now()}-${i}-${f.name}`, name: f.webkitRelativePath || f.name, path: '', size: f.size, state: 'hashing', progress: 0, error: '' }));
    setRows(previous => [...batch, ...previous].slice(0, 300));
    setBusy('upload');
    const taken = new Set();
    for (let i = 0; i < files.length; i++) {
      const file = files[i], row = batch[i];
      if (file.size > limits.fileBytes) { patch(row.key, { state: 'toolarge', error: `Máximo ${size(limits.fileBytes)} por archivo.` }); continue; }
      let sha;
      try { sha = await sha512File(file); } catch { patch(row.key, { state: 'error', error: 'No se pudo leer el archivo.' }); continue; }
      const path = placeFor(file, sha, taken);
      if (!path) { patch(row.key, { state: 'mismatch', error: 'Su SHA-512 no es ninguno de los que registra la constancia: no se sube.' }); continue; }
      taken.add(path);
      if (uploaded.get(path)) { patch(row.key, { state: 'done', path, progress: 1, error: '' }); continue; }
      patch(row.key, { state: 'uploading', path });
      // a big folder can hit the platform's per-visitor request limit (429): wait as told and go on by itself
      let status = 0, data: any = {};
      for (let attempt = 0; attempt < 6; attempt++) {
        const res = await upload(item.number, path, file, p => patch(row.key, { progress: p }));
        ({ status, data } = res);
        if (status !== 429 || attempt === 5 || !alive.current) break;
        patch(row.key, { state: 'waiting', progress: 0 });
        await new Promise(r => setTimeout(r, Math.min(30, Math.max(2, res.retryAfter || 10)) * 1000));
        if (!alive.current) return;
        patch(row.key, { state: 'uploading' });
      }
      if (!alive.current) return;
      if (data.ok) { patch(row.key, { state: 'done', progress: 1 }); onChange(data.project); }
      else patch(row.key, { state: 'error', error: data.error || (status === 0 ? 'Sin conexión. Vuelve a intentarlo.' : 'No se pudo subir.') });
    }
    if (alive.current) setBusy('');
  }

  const missing = project ? committed.filter(c => (c.path === null ? !project.files.length : !uploaded.has(c.path))) : [];
  const published = project?.status === 'published';
  const revoked = item.status !== 'vigente';
  const takenDown = project?.status === 'taken_down';   // the administrator took it down after a report

  return <div className="hst-body hst-project" ref={root}>
    <div className="hst-actions hst-actions--start">
      <button type="button" className="htk-button" onClick={onBack}>← Volver a mis constancias</button>
    </div>
    <p className="htk-muted">Aloja en la plataforma exactamente los archivos que registra <b>{item.number}</b> ({item.asset_name}). Cada archivo se comprueba aquí con su SHA-512 antes de subirse; solo se aceptan los que registra la constancia.</p>

    {revoked && <p className="htk-error" role="alert">Esta constancia está revocada: su proyecto no se puede publicar.</p>}
    {!ready && !revoked && <p className="hst-project-pending" role="status"><b>La publicación de proyectos se está activando en la plataforma.</b> Pronto podrás crear, subir y publicar aquí; tus constancias no cambian.</p>}

    {!project ? <form className="hst-project-create" onSubmit={create} noValidate>
      <label className="hst-field hst-field--wide"><span>Dirección del proyecto</span>
        <div className="hst-project-slug">
          <span aria-hidden="true">https://</span>
          <input data-autofocus value={slug} maxLength={40} autoComplete="off" spellCheck="false" aria-describedby="hst-project-url" aria-invalid={touched && !!problem}
            onChange={event => { setSlug(event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '')); setTouched(true); }} />
          <span aria-hidden="true">.{domain}</span>
        </div>
        <small id="hst-project-url">Se verá en <b className="hst-mono">https://{host}</b>. Letras minúsculas, números y guiones.</small>
        {touched && problem && <em role="alert">{problem}</em>}
      </label>
      <div className="hst-actions"><button type="submit" className="htk-button htk-button--primary" disabled={busy === 'create' || revoked || !ready}>{busy === 'create' ? 'Creando…' : 'Crear proyecto'}</button></div>
    </form> : <>
      <div className="hst-project-head">
        <div>
          <span className={`hst-badge${published ? '' : takenDown ? ' hst-badge--revocada' : ' hst-badge--draft'}`}>{published ? 'Publicado' : takenDown ? 'Retirado' : 'Borrador'}</span>
          <a className="hst-project-url hst-mono" href={project.url} target="_blank" rel="noreferrer" aria-label={`Ver proyecto en ${project.url} (se abre en otra pestaña)`}>{project.url.replace(/^https:\/\//, '')}</a>
        </div>
        {published && <a className="htk-button htk-button--primary" href={project.url} target="_blank" rel="noreferrer" data-autofocus>Ver proyecto ↗</a>}
      </div>

      {project.usage && <div className={`hst-project-usage${project.usage.over ? ' is-over' : ''}`}>
        <div className="hst-project-usage-row">
          <span>Este mes: <b>{project.usage.hits.toLocaleString('es')} {project.usage.hits === 1 ? 'visita' : 'visitas'}</b></span>
          <span className="htk-muted">{size(project.usage.bytes)} de {size(project.usage.limit)} de tráfico</span>
        </div>
        <Progress className="hst-project-progress" value={Math.min(100, Math.round(project.usage.bytes * 100 / Math.max(1, project.usage.limit)))} aria-label="Tráfico usado este mes" />
        {project.usage.over && <small className="hst-project-error" role="alert">Alcanzó el límite de tráfico del mes: su dirección muestra un aviso hasta el día 1 del mes que viene.</small>}
      </div>}
      <section aria-labelledby="hst-project-files-title">
        <h3 id="hst-project-files-title" className="hst-project-h">Archivos de la constancia <small className="htk-muted">{project.files.length} de {committed.length} · {size(project.bytes)} de {size(limits.projectBytes)}</small></h3>
        <ul className="hst-project-committed">
          {committed.map(c => { const have = c.path === null ? project.files[0] : uploaded.get(c.path); return <li key={c.path ?? 'single'} className={have ? 'is-done' : ''}>
            <span className="hst-project-dot" aria-hidden="true">{have ? '✓' : ''}</span>
            <span className="hst-project-path">{c.path ?? (have ? have.path : 'El archivo de la constancia')}</span>
            <small>{have ? `Subido · ${size(have.size)}` : 'Falta'}</small>
          </li>; })}
        </ul>
      </section>

      {takenDown && <p className="htk-error" role="alert"><b>El administrador retiró este proyecto</b>{project.takedownReason ? ` (${project.takedownReason})` : ''}. Su dirección muestra «Retirado por el administrador». Escribe al administrador si crees que es un error.</p>}
      {!revoked && ready && !takenDown && <div className={`hst-project-drop${over ? ' is-over' : ''}`}
        onDragOver={event => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={event => { event.preventDefault(); setOver(false); addFiles(event.dataTransfer.files); }}>
        <b>Arrastra aquí los archivos del proyecto</b>
        <p className="htk-muted">Se calcula su SHA-512 en tu navegador; solo se suben los que coinciden con la constancia.</p>
        <div className="hst-actions">
          <button type="button" className="htk-button" disabled={busy === 'upload'} onClick={() => filesInput.current?.click()}>Elegir archivos</button>
          {!single && <button type="button" className="htk-button" disabled={busy === 'upload'} onClick={() => folderInput.current?.click()}>Elegir carpeta</button>}
        </div>
        <input ref={filesInput} type="file" multiple hidden aria-label="Elegir archivos del proyecto" tabIndex={-1} onChange={event => { addFiles(event.target.files); event.target.value = ''; }} />
        <input ref={folderInput} type="file" multiple hidden aria-label="Elegir la carpeta del proyecto" tabIndex={-1} webkitdirectory="" directory="" onChange={event => { addFiles(event.target.files); event.target.value = ''; }} />
      </div>}

      {rows.length > 0 && <ul className="hst-project-queue" aria-label="Archivos elegidos" aria-live="polite">
        <AnimatePresence initial={false}>
          {rows.map(r => <motion.li key={r.key} className={`is-${r.state}`} initial={reduce ? false : { opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={reduce ? undefined : { opacity: 0 }} transition={{ duration: reduce ? 0 : .16 }}>
            <span className="hst-project-path" title={r.name}>{r.path && r.path !== r.name ? <>{r.name} <small className="htk-muted">→ {r.path}</small></> : r.name}</span>
            <small className="hst-project-state">{STATE_TEXT[r.state]}{r.state === 'uploading' ? ` ${Math.round(r.progress * 100)} %` : ''}</small>
            {r.state === 'uploading' && <Progress className="hst-project-progress" value={Math.round(r.progress * 100)} aria-label={`Subiendo ${r.name}`} />}
            {r.error && <small className="hst-project-error">{r.error}</small>}
          </motion.li>)}
        </AnimatePresence>
      </ul>}

      {missing.length > 0 && project.files.length > 0 && !published && <p className="htk-muted" role="note">Faltan {missing.length} archivo{missing.length === 1 ? '' : 's'}: puedes publicar ya y se verá sin ellos, o subirlos antes.</p>}
      <p className="htk-muted hst-project-note" role="note">El proyecto se muestra aislado de la plataforma: puede ejecutar sus scripts, pero no usa cookies ni <code>localStorage</code>. Cada respuesta enlaza a la verificación de su constancia.</p>

      <div className="hst-actions hst-project-actions">
        {published
          ? <button type="button" className="htk-button" disabled={!!busy} onClick={() => act('unpublish')}>{busy === 'unpublish' ? 'Retirando…' : 'Retirar publicación'}</button>
          : <button type="button" className="htk-button htk-button--primary" disabled={!!busy || revoked || !ready || takenDown || project.files.length === 0} onClick={() => act('publish')}
              title={project.files.length === 0 ? 'Sube al menos un archivo' : undefined}>{busy === 'publish' ? 'Publicando…' : 'Publicar proyecto'}</button>}
        {!confirmDelete
          ? <button type="button" className="htk-button hst-danger" disabled={!!busy || takenDown} onClick={() => setConfirmDelete(true)}>Eliminar proyecto</button>
          : <span className="hst-confirm" role="group" aria-label="Confirmar eliminación">
              <span>¿Eliminar el proyecto y su dirección? La constancia no se toca.</span>
              <button type="button" className="htk-button hst-danger hst-danger--solid" autoFocus disabled={!!busy} onClick={() => act('delete')}>{busy === 'delete' ? 'Eliminando…' : 'Sí, eliminar'}</button>
              <button type="button" className="htk-button" onClick={() => setConfirmDelete(false)}>Cancelar</button>
            </span>}
      </div>
    </>}
    {error && <p className="htk-error" role="alert">{error}</p>}
    {notice && !error && <p className="hst-project-ok" role="status">{notice}</p>}
    <SealServerLink item={item} />
  </div>;
}
