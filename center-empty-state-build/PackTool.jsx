import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import { Checkbox } from './animate-ui/checkbox-radix';
import { Progress } from './animate-ui/progress-radix';
import { pdfEngine } from './FilePreview';
import PackIcon from './PackIcon';
import { DEFAULTS, FORMATS, classify, pack } from './pack-engine';
import './tokenization.css';
import './pdf-extract.css';
import './pack-tool.css';

// Empaquetador: joins the files the user uploaded to Files into ONE document for an AI chat (Repomix-style). Every file is opened
// through the vault's own code prompt (window.HashcodFileVaultTotp.preview), read in this browser and packed here: nothing is uploaded.
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const PDF_PAGES = 200;
const kb = n => (n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

async function pdfText(blob) {
  const engine = await pdfEngine();
  const task = engine.load(new Uint8Array(await blob.arrayBuffer()));
  try {
    const doc = await task.promise;
    let text = '';
    for (let n = 1; n <= Math.min(doc.numPages, PDF_PAGES); n += 1) {
      const content = await (await doc.getPage(n)).getTextContent();
      text += `--- página ${n} ---\n` + content.items.map(item => item.str).join(' ') + '\n\n';
    }
    return text;
  } finally { task.destroy?.().catch?.(() => {}); }
}

const OPTIONS = [
  ['removeComments', 'Quitar comentarios'], ['compress', 'Comprimir código (solo estructura)'], ['removeEmptyLines', 'Quitar líneas vacías'],
  ['lineNumbers', 'Numerar líneas'], ['redact', 'Ocultar secretos (claves, tokens, contraseñas)'],
];

export default function PackTool({ files, loading, onRefresh, onPublish, onClose }) {
  const [selected, setSelected] = useState({});               // id -> true
  const [raw, setRaw] = useState({ entries: [], skipped: [] }); // what was read: [{path,text}] and [{path,reason}]
  const [progress, setProgress] = useState(null);             // { done, total, name }
  const [options, setOptions] = useState({ ...DEFAULTS });
  const [notice, setNotice] = useState({ kind: '', text: '' });
  const reduce = useReducedMotion();
  const alive = useRef(true), stop = useRef(false);

  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { onRefresh?.(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = event => { if (event.key === 'Escape' && !progress) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = previous; window.removeEventListener('keydown', onKey); };
  }, [onClose, progress]);

  const chosen = files.filter(file => selected[file.id]);
  const allSelected = files.length > 0 && chosen.length === files.length;
  const toggleAll = value => setSelected(value ? Object.fromEntries(files.map(file => [file.id, true])) : {});

  const build = useMemo(() => (raw.entries.length || raw.skipped.length ? pack(raw.entries, raw.skipped, options) : null), [raw, options]);

  const run = useCallback(async () => {
    if (!chosen.length || progress) return;
    const vault = window.HashcodFileVaultTotp;
    if (!vault?.preview) { setNotice({ kind: 'error', text: 'La verificación de archivos no está lista. Recarga la página.' }); return; }
    stop.current = false; setNotice({ kind: '', text: '' });
    const entries = [], skipped = [];
    for (let i = 0; i < chosen.length; i += 1) {
      const file = chosen[i], path = file.path || file.name || `archivo-${file.id}`;
      if (stop.current || !alive.current) break;
      setProgress({ done: i, total: chosen.length, name: path });
      const kind = classify(file.name, file.type);
      if (kind === 'binary') { skipped.push({ path, reason: 'formato no compatible (solo texto, código y PDF)' }); continue; }
      if ((file.size || 0) > MAX_FILE_BYTES) { skipped.push({ path, reason: `demasiado grande (${kb(file.size)}; máximo ${kb(MAX_FILE_BYTES)})` }); continue; }
      try {
        const blob = await vault.preview(file);                    // asks for this file's code, exactly as opening it does
        if (!blob) { skipped.push({ path, reason: 'no se verificó el código del archivo' }); continue; }
        const text = kind === 'pdf' ? await pdfText(blob) : await blob.text();
        if (!text.trim()) { skipped.push({ path, reason: 'sin texto (¿PDF escaneado o vacío?)' }); continue; }
        entries.push({ path, text });
      } catch { skipped.push({ path, reason: 'no se pudo leer' }); }
    }
    if (!alive.current) return;
    setProgress(null);
    setRaw({ entries, skipped });
    setNotice(entries.length ? { kind: 'ok', text: `Paquete listo: ${entries.length} archivo(s)${skipped.length ? `, ${skipped.length} omitido(s)` : ''}.` } : { kind: 'error', text: 'No se pudo empaquetar ningún archivo.' });
  }, [chosen, progress]);

  const name = `paquete-ia-${new Date().toISOString().slice(0, 10)}.${options.format === 'markdown' ? 'md' : options.format === 'xml' ? 'xml' : 'txt'}`;
  const blobOf = () => new Blob([build.text], { type: 'text/plain;charset=utf-8' });
  const copy = async () => {
    try { await navigator.clipboard.writeText(build.text); setNotice({ kind: 'ok', text: 'Copiado al portapapeles.' }); }
    catch { setNotice({ kind: 'error', text: 'No se pudo copiar. Usa «Descargar».' }); }
  };
  const download = () => { const url = URL.createObjectURL(blobOf()), link = document.createElement('a'); link.href = url; link.download = name; document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); };
  const save = async () => {
    const stored = await onPublish?.(new File([build.text], name, { type: 'text/plain' }));
    setNotice(stored ? { kind: 'ok', text: `Guardado en Files como ${name}.` } : { kind: 'error', text: 'No se guardó el archivo. Revisa el aviso de Files.' });
  };

  const tokenLimit = 200000;
  return createPortal(<div className="htk-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !progress) onClose(); }}>
    <motion.section id="d5PackTool" className="htk-shell htk-shell--wide hpx hpk" role="dialog" aria-modal="true" aria-labelledby="hpk-title"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: .985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: reduce ? 0 : .2 }}>
      <header className="htk-header">
        <div className="htk-title-group"><span className="htk-mark"><PackIcon /></span>
          <div><span className="htk-eyebrow">Hashcod · Repomix</span><h2 id="hpk-title">Empaquetador</h2></div></div>
        <button className="htk-icon-button" type="button" aria-label="Cerrar" disabled={!!progress} onClick={onClose}>×</button>
      </header>
      {notice.text && <p className={notice.kind === 'ok' ? 'htk-notice' : 'htk-error'} role={notice.kind === 'ok' ? 'status' : 'alert'}>{notice.text}</p>}
      <div className="hpk-body">
        <div className="hpk-side">
          <div className="hpk-head"><h3>Tus archivos de Files</h3>
            <label className="hpx-check"><Checkbox checked={allSelected} disabled={!files.length || !!progress} onCheckedChange={value => toggleAll(value === true)} aria-label="Seleccionar todos" /><span>Todos ({files.length})</span></label></div>
          <ul className="hpk-files">
            {files.map(file => <li key={file.id}><label className="hpx-check"><Checkbox checked={Boolean(selected[file.id])} disabled={!!progress}
              onCheckedChange={value => setSelected(current => ({ ...current, [file.id]: value === true }))} aria-label={`Incluir ${file.name}`} />
              <span className="hpk-file"><strong title={file.name}>{file.name}</strong><small>{kb(file.size || 0)}{classify(file.name, file.type) === 'binary' ? ' · se omitirá' : ''}</small></span></label></li>)}
          </ul>
          {loading && <p className="htk-muted">Cargando archivos…</p>}
          {!loading && !files.length && <p className="htk-muted">Todavía no hay archivos. Sube uno desde Files.</p>}
          <p className="htk-muted">Cada archivo pide su código (el mismo que para abrirlo). Se lee en tu navegador: nada se sube.</p>
          <fieldset className="hpk-options"><legend>Opciones</legend>
            <label className="hpk-field"><span>Formato</span><select value={options.format} onChange={event => setOptions({ ...options, format: event.target.value })}>{Object.entries(FORMATS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
            {OPTIONS.map(([key, label]) => <label key={key} className="hpx-check"><Checkbox checked={Boolean(options[key])} onCheckedChange={value => setOptions({ ...options, [key]: value === true })} aria-label={label} /><span>{label}</span></label>)}
            <label className="hpk-field"><span>Instrucciones para la IA (opcional)</span><textarea rows={3} maxLength={2000} value={options.header} onChange={event => setOptions({ ...options, header: event.target.value })} placeholder="Ej.: Resume los documentos y señala contradicciones." /></label>
          </fieldset>
          {progress && <div className="hpk-progress"><Progress value={Math.round(100 * progress.done / progress.total)} aria-label="Avance" /><small role="status">Leyendo {progress.done + 1} de {progress.total}: {progress.name}</small><button type="button" className="htk-button" onClick={() => { stop.current = true; }}>Detener</button></div>}
          <div className="hpk-actions"><button type="button" className="htk-button htk-button--primary" disabled={!chosen.length || !!progress} onClick={run}>{progress ? 'Empaquetando…' : `Empaquetar ${chosen.length || ''} archivo(s)`}</button></div>
        </div>

        <section className="hpk-out" aria-label="Paquete">
          {!build && <p className="htk-muted hpk-empty">Elige tus archivos y pulsa «Empaquetar». Aquí verás el documento único, su tamaño en tokens y los secretos encontrados.</p>}
          {build && <>
            <div className="hpk-stats" role="status">
              <span><b>{build.stats.files}</b> archivos</span><span><b>{build.stats.chars.toLocaleString('es')}</b> caracteres</span>
              <span className={build.stats.tokens > tokenLimit ? 'hpk-warn' : ''}>≈ <b>{build.stats.tokens.toLocaleString('es')}</b> tokens</span>
              {build.stats.skipped > 0 && <span><b>{build.stats.skipped}</b> omitidos</span>}
            </div>
            {build.stats.tokens > tokenLimit && <p className="htk-muted hpk-warn">Es grande para muchos modelos (más de {tokenLimit.toLocaleString('es')} tokens aprox.). Prueba «Comprimir código» o elige menos archivos.</p>}
            {build.findings.length > 0 && <details className="hpk-secrets" open><summary>{build.findings.length} secreto(s) detectado(s) {options.redact ? 'y ocultados' : '— NO ocultados'}</summary>
              <ul>{build.findings.slice(0, 50).map((f, i) => <li key={i}>{f.rule} · {f.path}:{f.line}</li>)}</ul></details>}
            <div className="hpk-bar">
              <button type="button" className="htk-button htk-button--primary" onClick={copy}>Copiar</button>
              <button type="button" className="htk-button" onClick={download}>Descargar</button>
              {onPublish && <button type="button" className="htk-button" onClick={save}>Guardar en Files</button>}
            </div>
            <textarea className="hpk-preview" readOnly spellCheck={false} aria-label="Vista previa del paquete" value={build.text.length > 60000 ? build.text.slice(0, 60000) + '\n\n… (vista previa; el paquete completo es lo que copias o descargas)' : build.text} />
          </>}
        </section>
      </div>
      <footer className="htk-footer"><span className="htk-muted">Inspirado en <a href="https://github.com/yamadashy/repomix" target="_blank" rel="noopener noreferrer">Repomix</a> (MIT): una sola salida para IA con resumen, estructura, contenido y detección de secretos. Los tokens son una estimación (≈ 4 caracteres cada uno).</span></footer>
    </motion.section>
  </div>, document.body);
}
