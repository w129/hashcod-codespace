import React, { useEffect, useState } from 'react';

// Shared by the admin issuing form (SealTool) and the account's self-service request (SealRequests).
const size = n => (n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

// Local preview of a tokenized file. Built from the in-memory File only: nothing is uploaded, and html/svg documents are never opened as blob pages.
const PREVIEWABLE = /^(image\/(png|jpe?g|gif|webp|avif|bmp)|application\/pdf|audio\/|video\/)/;
const TEXTUAL = /^(text\/(plain|markdown|csv)|application\/json)$|\.(txt|md|csv|json|log|ya?ml|toml)$/i;
export default function FilePreview({ entry }) {
  const { file } = entry;
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  useEffect(() => {
    if (!file) return undefined;
    let made = '', live = true;
    if (PREVIEWABLE.test(file.type)) { made = URL.createObjectURL(file); setUrl(made); }
    if (TEXTUAL.test(file.type) || TEXTUAL.test(file.name)) file.slice(0, 4096).text().then(value => { if (live) setText(value); }).catch(() => {});
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [file]);
  if (!file) return null;
  const kind = file.type;
  return <figure className="hst-preview">
    {url && kind.startsWith('image/') && <img src={url} alt={`Vista del archivo ${entry.path}`} />}
    {url && kind.startsWith('video/') && <video src={url} controls preload="metadata" />}
    {url && kind.startsWith('audio/') && <audio src={url} controls preload="metadata" />}
    {text && <pre tabIndex={0}>{text}{file.size > 4096 ? '\n…' : ''}</pre>}
    {!url && !text && <p className="htk-muted">Sin vista previa para este tipo de archivo ({kind || 'desconocido'}). El hash identifica su contenido.</p>}
    <figcaption><b>{entry.path}</b> · {size(entry.size)}{kind ? ` · ${kind}` : ''}<br /><code>SHA-512 {entry.sha512.slice(0, 32)}…</code>
      {url && (kind === 'application/pdf' || kind.startsWith('image/')) && <> · <a href={url} target="_blank" rel="noreferrer">Abrir</a></>}</figcaption>
  </figure>;
}

