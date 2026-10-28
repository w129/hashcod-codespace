import React, { useId, useRef, useState } from 'react';

// A collapsible drop zone for a Hashcod `hashcod_pq_key` JSON file (invitation on sign-up, private key on
// login): collapsed it is just a header row (click to expand); expanded it is a drag/drop + browse zone.
// Visual pattern only — no menu content is reused from anywhere else.
export function KeyFileDrop({ label, hint, file, error, disabled, onFile }) {
  const [open, setOpen] = useState(true);
  const [dragOver, setDragOver] = useState(false);
  const inputId = useId();
  const inputRef = useRef(null);

  function readFile(f) {
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      let parsed = null, problem = '';
      try { parsed = JSON.parse(String(reader.result || '')); if (!parsed || typeof parsed !== 'object') throw new Error(); }
      catch { problem = 'Ese archivo no es un JSON válido.'; }
      onFile(parsed, f.name, problem);
    };
    reader.onerror = () => onFile(null, f.name, 'No se pudo leer el archivo.');
    reader.readAsText(f);
  }

  return <div className="hau-keydrop">
    <button type="button" className="hau-keydrop-head" aria-expanded={open} onClick={() => setOpen(v => !v)} disabled={disabled}>
      <span className="hau-keydrop-chevron" aria-hidden="true" style={{ transform: open ? 'rotate(90deg)' : 'none' }}>›</span>
      <span className="hau-keydrop-label">{label}</span>
      {file && <span className="hau-keydrop-filename">{file}</span>}
    </button>
    {open && <div className="hau-keydrop-body">
      <label
        htmlFor={inputId}
        className={'hau-keydrop-zone' + (dragOver ? ' hau-keydrop-zone--over' : '') + (file ? ' hau-keydrop-zone--filled' : '')}
        onDragOver={e => { e.preventDefault(); if (!disabled) setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={e => { e.preventDefault(); setDragOver(false); if (!disabled) readFile(e.dataTransfer.files?.[0]); }}
      >
        <input ref={inputRef} id={inputId} type="file" accept="application/json,.json" disabled={disabled} className="hau-sr"
          onChange={e => readFile(e.target.files?.[0])} />
        {file
          ? <>
            <span className="hau-keydrop-check" aria-hidden="true">✓</span>
            <span>{file}</span>
            <button type="button" className="hau-keydrop-clear" disabled={disabled}
              onClick={e => { e.preventDefault(); if (inputRef.current) inputRef.current.value = ''; onFile(null, '', ''); }}>Quitar</button>
          </>
          : <span>Arrastra el archivo .json aquí o haz clic para elegirlo</span>}
      </label>
      {hint && !error && <p className="hau-keydrop-hint">{hint}</p>}
      {error && <p className="hau-error" role="alert">{error}</p>}
    </div>}
  </div>;
}

// Shown once, right after sign-up: the account's own DNI and hybrid key pair. Losing the private-key
// file means losing access to the account for good (the server never stores it), so continuing is gated
// on a confirmation. The DNI is the account's identifier from here on — there is no e-mail to remember.
export function TwoKeyFilesPanel({ dni, publicFile, privateFile, onContinue }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyDni = async () => { try { await navigator.clipboard.writeText(dni || ''); setCopied(true); } catch { setCopied(false); } };
  const download = (data, filename) => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: filename });
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  return <div className="hau-inner">
    <h1 id="hau-title">Tu cuenta y tus dos llaves</h1>
    {dni && <div className="hau-dni">
      <span className="hau-dni-label">Tu DNI</span>
      <span className="hau-dni-value">{dni}</span>
      <button type="button" className="hau-ghost" onClick={copyDni}>{copied ? 'Copiado ✓' : 'Copiar'}</button>
    </div>}
    <p className="hau-note">Tu DNI es el identificador de tu cuenta (reemplaza al correo): se deriva de tu propio par de llaves híbrido ML-DSA-87 + Ed448. Descarga los dos archivos: la llave privada es la única forma de iniciar sesión después y no se puede recuperar si la pierdes.</p>
    <div className="hau-row">
      <button type="button" className="hau-ghost" onClick={() => download(publicFile, 'hashcod-clave-publica.json')}>Descargar clave pública</button>
      <button type="button" className="hau-ghost" onClick={() => download(privateFile, 'hashcod-clave-privada.json')}>Descargar clave privada</button>
    </div>
    <label className="hau-check"><input type="checkbox" checked={saved} onChange={e => setSaved(e.target.checked)} /> Ya descargué y guardé mis dos archivos</label>
    <button className="hau-submit" type="button" disabled={!saved} onClick={onContinue}>Entrar a Hashcod</button>
  </div>;
}
