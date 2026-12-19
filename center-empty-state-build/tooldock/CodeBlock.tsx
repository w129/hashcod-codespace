import React, { useEffect, useRef, useState } from 'react';
import { Copy, Check, Pencil, Trash2, LoaderCircle } from 'lucide-react';

// Bloques de código de la tooldock. Se dibujan con el MISMO Markdown del MCSI skill-creation (el núcleo diferido
// components/code-editor/bundle-entry.js: marked + DOMPurify + las cabeceras de lenguaje), como la vista Markdown de Hashcod Send:
// un bloque «markdown» se ve como documento; cualquier otro, como bloque de código con su lenguaje.
const CORE_URL = '/components/code-editor/bundle-entry.js?v=20261202-raas1';

export const LANG_LABELS = { typescript: 'TypeScript', javascript: 'JavaScript', tsx: 'TSX', jsx: 'JSX', python: 'Python', php: 'PHP', go: 'Go', rust: 'Rust',
  java: 'Java', kotlin: 'Kotlin', swift: 'Swift', c: 'C', cpp: 'C++', csharp: 'C#', ruby: 'Ruby', html: 'HTML', css: 'CSS', json: 'JSON', yaml: 'YAML',
  toml: 'TOML', sql: 'SQL', bash: 'Bash', powershell: 'PowerShell', dockerfile: 'Dockerfile', markdown: 'Markdown', text: 'Texto' };
// Abreviatura del ícono en la dock (como la placa de un lenguaje).
export const LANG_SHORT = { typescript: 'TS', javascript: 'JS', tsx: 'TSX', jsx: 'JSX', python: 'PY', php: 'PHP', go: 'GO', rust: 'RS', java: 'JV', kotlin: 'KT',
  swift: 'SW', c: 'C', cpp: 'C++', csharp: 'C#', ruby: 'RB', html: 'HTML', css: 'CSS', json: '{ }', yaml: 'YML', toml: 'TML', sql: 'SQL', bash: '$_',
  powershell: 'PS', dockerfile: 'DKR', markdown: 'MD', text: 'TXT' };

/** El Markdown que se dibuja: el bloque cercado con una valla más larga que cualquier racha de ` del código. */
export function blockMarkdown(lang, code) {
  if (lang === 'markdown') return code;
  const run = Math.max(2, ...Array.from(code.matchAll(/`+/g), m => m[0].length));
  const fence = '`'.repeat(run + 1);
  return `${fence}${lang === 'text' ? '' : lang}\n${code.replace(/\n$/, '')}\n${fence}`;
}

let corePromise = null;
const renderMarkdown = md => {
  corePromise ||= import(/* @vite-ignore */ CORE_URL).catch(e => { corePromise = null; throw e; });
  return corePromise.then(({ core }) => core.tools.renderMarkdown(md, { readOnly: true }));
};

export function CodeView({ item, onEdit, onRemove }) {
  const [state, setState] = useState({ status: 'loading', html: '' });
  const [copied, setCopied] = useState(false);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    let live = true;
    setState({ status: 'loading', html: '' });
    renderMarkdown(blockMarkdown(item.lang, item.code))
      .then(html => { if (live) setState({ status: 'ready', html }); })
      .catch(() => { if (live) setState({ status: 'plain', html: '' }); });   // sin el núcleo: el código tal cual, nunca vacío
    return () => { live = false; };
  }, [item.lang, item.code]);
  const copy = async () => { try { await navigator.clipboard.writeText(item.code); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { /* sin permiso */ } };
  return (
    <article className="tdk-code" data-testid="code-view">
      <header className="tdk-code-head">
        <span className="tdk-code-badge" data-lang={item.lang} aria-hidden="true">{LANG_SHORT[item.lang] || 'TXT'}</span>
        <div className="tdk-code-title"><h3>{item.title}</h3><p>{LANG_LABELS[item.lang] || 'Texto'} · {(n => `${n.toLocaleString('es')} ${n === 1 ? 'línea' : 'líneas'}`)(item.code.split('\n').length)}</p></div>
      </header>
      <div className="hce-block tdk-code-body">
        {state.status === 'loading' ? <div className="tdk-state" role="status"><LoaderCircle aria-hidden size={16} className="tdk-spin" />Dibujando…</div> : null}
        {state.status === 'ready' ? <div className="hce-md" aria-label={`Bloque ${item.title}`} dangerouslySetInnerHTML={{ __html: state.html }} /> : null}
        {state.status === 'plain' ? <div className="hce-md"><pre><code>{item.code}</code></pre></div> : null}
      </div>
      <footer className="tdk-actions">
        <button type="button" className="tdk-btn tdk-btn--primary" onClick={copy}>{copied ? <Check aria-hidden size={15} strokeWidth={2} /> : <Copy aria-hidden size={15} strokeWidth={1.75} />}{copied ? 'Copiado' : 'Copiar código'}</button>
        <button type="button" className="tdk-btn" onClick={onEdit}><Pencil aria-hidden size={15} strokeWidth={1.75} />Editar</button>
        <button type="button" className={`tdk-btn tdk-btn--danger${confirm ? ' is-confirm' : ''}`} onBlur={() => setConfirm(false)}
          onClick={() => { if (confirm) onRemove(); else setConfirm(true); }}><Trash2 aria-hidden size={15} strokeWidth={1.75} />{confirm ? '¿Quitar? Confirmar' : 'Quitar'}</button>
      </footer>
    </article>
  );
}

export function CodeEditor({ item, langs, maxBytes, onSave, onCancel }: { item?: any; langs: any; maxBytes: any; onSave: (v: any) => any; onCancel: () => void }) {
  const [title, setTitle] = useState(item?.title || '');
  const [lang, setLang] = useState(item?.lang || 'typescript');
  const [code, setCode] = useState(item?.code || '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const first = useRef(null);
  useEffect(() => { first.current?.focus(); }, []);
  const bytes = new Blob([code]).size;
  const submit = async e => {
    e.preventDefault();
    if (!title.trim()) { setError('Ponle un título al bloque.'); return; }
    if (!code.trim()) { setError('Escribe o pega el código.'); return; }
    if (bytes > maxBytes) { setError('Cada bloque puede tener hasta 64 KB.'); return; }
    setBusy(true); setError('');
    try { await onSave({ title, lang, code }); } catch (err) { setError(err.message || 'No se pudo guardar.'); } finally { setBusy(false); }
  };
  // Tab escribe dos espacios (como el editor); Esc sale del campo para que Tab vuelva a moverse.
  const keys = e => {
    if (e.key === 'Tab' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      const t = e.currentTarget, s = t.selectionStart, end = t.selectionEnd;
      const next = code.slice(0, s) + '  ' + code.slice(end);
      setCode(next);
      requestAnimationFrame(() => { t.selectionStart = t.selectionEnd = s + 2; });
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') submit(e);
  };
  return (
    <form className="tdk-form" onSubmit={submit} noValidate>
      <h3 className="tdk-form-title">{item ? 'Editar bloque de código' : 'Nuevo bloque de código'}</h3>
      <p className="tdk-form-help">Se guarda en tu tooldock y se ve con el Markdown del MCSI skill-creation. Elige «Markdown» para escribir un documento.</p>
      <div className="tdk-form-row">
        <label className="tdk-field tdk-field--grow"><span>Título</span>
          <input ref={first} data-autofocus value={title} maxLength={80} onChange={e => setTitle(e.target.value)} placeholder="Ej.: Hook para leer la sesión" autoComplete="off" /></label>
        <label className="tdk-field"><span>Lenguaje</span>
          <select value={lang} onChange={e => setLang(e.target.value)}>{langs.map(l => <option key={l} value={l}>{LANG_LABELS[l] || l}</option>)}</select></label>
      </div>
      <label className="tdk-field"><span>Código</span>
        <textarea className="tdk-textarea" value={code} onChange={e => setCode(e.target.value)} onKeyDown={keys} spellCheck="false" autoCapitalize="off" autoCorrect="off"
          rows={12} placeholder={lang === 'markdown' ? '# Título\n\nEscribe en Markdown…' : 'Pega o escribe tu código…'} aria-describedby="tdk-code-size" /></label>
      <p className="tdk-form-meta" id="tdk-code-size" data-over={bytes > maxBytes || undefined}>{(bytes / 1024).toFixed(1)} KB de 64 KB · Tab escribe espacios · Ctrl+Enter guarda</p>
      {error ? <p className="tdk-form-error" role="alert">{error}</p> : null}
      <footer className="tdk-actions">
        <button type="submit" className="tdk-btn tdk-btn--primary" disabled={busy}>{busy ? <LoaderCircle aria-hidden size={15} className="tdk-spin" /> : null}{item ? 'Guardar cambios' : 'Agregar a la dock'}</button>
        <button type="button" className="tdk-btn" onClick={onCancel} disabled={busy}>Cancelar</button>
      </footer>
    </form>
  );
}
