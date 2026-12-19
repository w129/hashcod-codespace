import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { merkleRoot, sha512File } from './seal-hash';
import FilePreview from './SealFilePreview';

const ASSET_TYPES = {
  model: 'Modelo', weights: 'Pesos', dataset: 'Dataset', prompt: 'Prompt',
  prompt_pack: 'Paquete de prompts', agent: 'Agente', skill: 'Skill', code: 'Código', output: 'Output',
};
const AI_USE = { none: 'Sin IA', assisted: 'Asistido por IA', generated: 'Generado con IA' };
const HOLDER = { persona_fisica: 'Persona física', persona_juridica: 'Persona jurídica' };
const FIELD_TEXT = {
  holderName: 'Indica tu nombre o razón social.',
  assetName: 'Indica el nombre de la obra.',
  version: 'Indica la versión.',
  declaration: 'Debes aceptar la declaración.',
  asset: 'Elige el archivo de tu obra.',
  taxId: 'Cédula/RNC no válido.',
};
const MAX_FILES = 200;
const fmtSize = n => (n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

/**
 * Centered modal («ventanita») opened when an hourly-plan (5h / 15h / 24h) account emits a constancia.
 * Computes the file SHA-512 / Merkle root locally and POSTs to /api/constancia/mine/seal,
 * which always seals Dilithium-5 (ML-DSA-87), HMAC-SHA-512, and AES-256-GCM onto page 3 of the PDF.
 */
export default function RentalSealModal({ rental, onClose, onIssued, initialAssetName = '', initialAiUse = 'none' }) {
  const [form, setForm] = useState({
    holderType: 'persona_fisica',
    holderName: '',
    taxId: '',
    assetName: initialAssetName,
    assetType: 'output',
    version: '1',
    license: '',
    description: '',
    aiUse: AI_USE[initialAiUse] ? initialAiUse : 'none',
    visibility: 'public',
    declaration: false,
  });
  const [files, setFiles] = useState([]);
  const [hashing, setHashing] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [errors, setErrors] = useState<Record<string, any>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  const firstInput = useRef(null);

  useEffect(() => {
    alive.current = true;
    firstInput.current?.focus();
    const onKey = e => {
      if (e.key === 'Escape' && !busy) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      alive.current = false;
      window.removeEventListener('keydown', onKey, true);
    };
  }, [busy, onClose]);

  const set = (key, value) => {
    setForm(f => ({ ...f, [key]: value }));
    setErrors(e => ({ ...e, [key]: undefined }));
  };

  const addFiles = async list => {
    const picked = Array.from<File>(list || []).slice(0, Math.max(0, MAX_FILES - files.length));
    if (!picked.length) return;
    const total = picked.reduce((a, f) => a + f.size, 0);
    let base = 0;
    const added = [];
    for (const file of picked) {
      const sha = await sha512File(file, (bytes?: number) => alive.current && setHashing({ done: base + bytes, total }));
      base += file.size;
      added.push({ path: file.webkitRelativePath || file.name, size: file.size, sha512: sha, file });
    }
    if (!alive.current) return;
    setHashing(null);
    setFiles(cur => [...cur.filter(f => !added.some(a => a.path === f.path)), ...added]);
    setErrors(e => ({ ...e, asset: undefined }));
    if (!form.assetName && added[0]) set('assetName', added[0].path.replace(/\.[^.]+$/, ''));
  };

  const root = files.length > 1
    ? merkleRoot(files.map(f => ({ path: f.path, sha512: f.sha512 })))
    : files[0]?.sha512 || '';

  const submit = async event => {
    event.preventDefault();
    if (busy || hashing) return;
    const local: Record<string, string> = {};
    if (form.holderName.trim().length < 2) local.holderName = FIELD_TEXT.holderName;
    if (!form.assetName.trim()) local.assetName = FIELD_TEXT.assetName;
    if (!form.version.trim()) local.version = FIELD_TEXT.version;
    if (!form.declaration) local.declaration = FIELD_TEXT.declaration;
    if (!files.length) local.asset = FIELD_TEXT.asset;
    setErrors(local);
    if (Object.keys(local).length) return;

    const payload = {
      ...form,
      ...(files.length > 1
        ? { manifest: files.map(f => ({ path: f.path, sha512: f.sha512 })) }
        : { digest: files[0].sha512 }),
    };

    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/constancia/mine/seal', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => ({}));
      if (!alive.current) return;
      setBusy(false);
      if (response.ok && data.ok) {
        onIssued(data);
        return;
      }
      if (data.fields) {
        setErrors(Object.fromEntries(Object.keys(data.fields).map(k => [k, FIELD_TEXT[k] || 'Revisa este campo.'])));
      }
      setError(data.error || 'No se pudo emitir la constancia.');
    } catch {
      if (!alive.current) return;
      setBusy(false);
      setError('No se pudo conectar con el servidor para emitir la constancia.');
    }
  };

  return createPortal(
    <div
      className="hst-emit-backdrop"
      onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}
    >
      <section
        className="hst-emit-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="hst-emit-title"
        data-testid="rental-seal-modal"
      >
        <header className="hst-emit-head">
          <div>
            <span className="htk-eyebrow">Hashcod · PSOT · Plan {rental?.plan || 'h'}</span>
            <h3 id="hst-emit-title">Emitir constancia</h3>
          </div>
          <button type="button" className="htk-icon-button" aria-label="Cerrar ventana" disabled={busy} onClick={onClose}>×</button>
        </header>

        <form className="hst-emit-body" onSubmit={submit} noValidate>
          <div className="hst-p3-banner" role="note" data-testid="p3-crypto-banner">
            <strong>Hoja 3 del certificado</strong>
            <span>Se incluirán automáticamente los códigos firmados: <code>Dilithium-5 (ML-DSA-87)</code> · <code>HMAC-SHA-512</code> · <code>AES-256-GCM</code>.</span>
          </div>

          <fieldset className="hst-grid" disabled={busy || !!hashing}>
            <legend>Archivo(s) de la obra</legend>
            <div
              className={`hst-drop hst-field--wide${dragging ? ' hst-drop--over' : ''}`}
              onDragOver={e => { e.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={e => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); }}
            >
              <label>
                <input type="file" multiple data-testid="rental-seal-file" onChange={e => { addFiles(e.target.files); e.target.value = ''; }} />
                <strong>{files.length ? 'Añade más archivos' : 'Elige o arrastra el archivo a certificar'}</strong>
                <small>Tu archivo no se sube: su huella SHA-512 se calcula en tu navegador.</small>
              </label>
            </div>
            {hashing && <p className="hst-field--wide htk-muted" role="status">Calculando huella… {fmtSize(hashing.done)} de {fmtSize(hashing.total)}</p>}
            {errors.asset && <em className="hst-field--wide" role="alert">{errors.asset}</em>}
            {files.length > 0 && (
              <ul className="hst-files hst-field--wide">
                {files.map(f => (
                  <li key={f.path}>
                    <span>{f.path}</span>
                    <small>{fmtSize(f.size)}</small>
                    <code>{f.sha512.slice(0, 20)}…</code>
                    <button type="button" aria-label={`Quitar ${f.path}`} onClick={() => setFiles(c => c.filter(x => x.path !== f.path))}>×</button>
                  </li>
                ))}
              </ul>
            )}
            {files.length > 0 && (
              <div className="hst-previews hst-field--wide" aria-label="Vista previa">
                {files.slice(0, 2).map(f => <FilePreview key={f.path} entry={f} />)}
              </div>
            )}
            {root && <p className="hst-root hst-field--wide"><b>{files.length > 1 ? 'Raíz Merkle (SHA-512)' : 'Huella SHA-512'}</b><code>{root}</code></p>}
          </fieldset>

          <fieldset className="hst-grid" disabled={busy}>
            <legend>Tus datos y datos de la obra</legend>
            <label className="hst-field">
              <span>Nombre o razón social *</span>
              <input ref={firstInput} maxLength={200} autoComplete="name" data-testid="rental-seal-holder" value={form.holderName} onChange={e => set('holderName', e.target.value)} />
              {errors.holderName && <em role="alert">{errors.holderName}</em>}
            </label>
            <label className="hst-field">
              <span>Tipo de titular</span>
              <select value={form.holderType} onChange={e => set('holderType', e.target.value)}>
                {Object.entries(HOLDER).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <label className="hst-field">
              <span>Cédula / RNC (opcional)</span>
              <input maxLength={32} value={form.taxId} onChange={e => set('taxId', e.target.value)} />
              {errors.taxId && <em role="alert">{errors.taxId}</em>}
            </label>
            <label className="hst-field">
              <span>Nombre de la obra *</span>
              <input maxLength={200} data-testid="rental-seal-asset" value={form.assetName} onChange={e => set('assetName', e.target.value)} />
              {errors.assetName && <em role="alert">{errors.assetName}</em>}
            </label>
            <label className="hst-field">
              <span>Tipo de activo</span>
              <select value={form.assetType} onChange={e => set('assetType', e.target.value)}>
                {Object.entries(ASSET_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <label className="hst-field">
              <span>Versión *</span>
              <input maxLength={60} data-testid="rental-seal-version" value={form.version} onChange={e => set('version', e.target.value)} />
              {errors.version && <em role="alert">{errors.version}</em>}
            </label>
            <label className="hst-field">
              <span>Uso de IA</span>
              <select value={form.aiUse} onChange={e => set('aiUse', e.target.value)}>
                {Object.entries(AI_USE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <label className="hst-field">
              <span>Visibilidad</span>
              <select value={form.visibility} onChange={e => set('visibility', e.target.value)}>
                <option value="public">Pública</option>
                <option value="private">Privada</option>
              </select>
            </label>
            <label className="hst-field hst-field--wide">
              <span>Descripción breve (opcional)</span>
              <textarea rows={2} maxLength={500} value={form.description} onChange={e => set('description', e.target.value)} />
            </label>
            <label className="hst-check hst-field--wide">
              <input type="checkbox" data-testid="rental-seal-declaration" checked={form.declaration} onChange={e => set('declaration', e.target.checked)} />
              <span><b>Declaro que soy el autor o titular legítimo</b> de esta obra y que la información es veraz.</span>
            </label>
            {errors.declaration && <em className="hst-field--wide" role="alert">{errors.declaration}</em>}
          </fieldset>

          {error && <p className="htk-notice htk-notice--warn" role="alert">{error}</p>}

          <div className="hst-actions">
            <button type="button" className="htk-button" disabled={busy} onClick={onClose}>Cancelar</button>
            <button type="submit" className="htk-button htk-button--primary" data-testid="rental-seal-submit" disabled={busy || !!hashing}>
              {busy ? 'Emitiendo certificado…' : 'Emitir certificado'}
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  );
}
