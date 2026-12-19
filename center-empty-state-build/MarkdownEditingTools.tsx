import React, { useEffect, useRef, useState } from 'react';
import { Bold, CheckCheck, ChevronDown, Code, Download, FileUp, Heading2, Highlighter, Italic, Link, List, ListOrdered, Presentation, Quote, Redo2, Table, Undo2, Wand2 } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import './MarkdownEditingTools.css';

const MAX_TEXT = 1024 * 1024;
const MAX_UPLOAD = 8 * MAX_TEXT;
const size = value => new TextEncoder().encode(value).length;
const FORMATS: [string, string, LucideIcon][] = [['bold', 'Negrita', Bold], ['italic', 'Cursiva', Italic], ['mark', 'Resaltar texto', Highlighter], ['heading', 'Encabezado', Heading2], ['list', 'Lista', List], ['ordered', 'Lista numerada', ListOrdered], ['quote', 'Cita', Quote], ['link', 'Enlace', Link], ['code', 'Código', Code], ['table', 'Tabla', Table]];
const TEMPLATE = '# Mi presentación\n\nUna idea para compartir.\n\n---\n\n# Segunda diapositiva\n\n- Un punto importante\n- Un siguiente paso\n';

function formatted(content, start, end, command) {
  let before = '', after = '', selected = content.slice(start, end);
  if (['heading', 'list', 'ordered', 'quote'].includes(command)) {
    start = start ? content.lastIndexOf('\n', start - 1) + 1 : 0;
    const next = content.indexOf('\n', end); end = next < 0 ? content.length : next;
    selected = content.slice(start, end) || 'Texto';
    const prefix = { heading: '## ', list: '- ', quote: '> ' }[command];
    selected = selected.split('\n').map((line, index) => `${command === 'ordered' ? `${index + 1}. ` : prefix}${line}`).join('\n');
  } else if (command === 'table') selected = '\n| Columna | Detalle |\n| --- | --- |\n| Dato | Descripción |\n';
  else if (command === 'link') { before = '['; selected ||= 'Texto del enlace'; after = '](https://ejemplo.com)'; }
  else if (command === 'code') { const block = selected.includes('\n'); before = block ? '```text\n' : '`'; after = block ? '\n```' : '`'; selected ||= 'código'; }
  else if (command === 'mark') { if (selected.includes('\n')) selected = selected.split('\n').map(line => line.trim() ? `==${line}==` : line).join('\n'); else { before = '=='; after = '=='; selected ||= 'texto'; } }
  else { before = command === 'bold' ? '**' : command === 'mark' ? '==' : '*'; after = before; selected ||= 'texto'; }
  const insert = `${before}${selected}${after}`;
  return { content: content.slice(0, start) + insert + content.slice(end), start: start + before.length, end: start + before.length + selected.length };
}
function download(html, name) {
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
  const link = document.createElement('a'); link.href = url; link.download = name;
  document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function presentationFrame(html) {
  // The child inherits the platform CSP: reuse its nonce only for the trusted engine output.
  const nonce = document.querySelector<HTMLElement>('script[nonce]')?.nonce || document.querySelector<HTMLElement>('style[nonce]')?.nonce || '';
  const validNonce = /^[A-Za-z0-9+/_-]{16,256}$/.test(nonce) ? nonce : '';
  const deck = new DOMParser().parseFromString(html, 'text/html');
  deck.querySelectorAll('script[src],base').forEach(node => node.remove());
  if (validNonce) deck.querySelectorAll('script,style').forEach(node => node.setAttribute('nonce', validNonce));
  const policy = deck.createElement('meta'); policy.httpEquiv = 'Content-Security-Policy';
  const inline = validNonce ? `'nonce-${validNonce}'` : "'unsafe-inline'";
  policy.content = `default-src 'none'; script-src ${inline}; style-src ${inline}; style-src-attr 'unsafe-inline'; img-src data:; connect-src 'none'; font-src 'none'; base-uri 'none'; form-action 'none';`;
  deck.head.prepend(policy);
  return '<!doctype html>\n' + deck.documentElement.outerHTML;
}

export default function MarkdownEditingTools({ content, title, documentKey, disabled, editorRef, onChange, onReplace, onImport, onGoToLine, onRevealEditor }) {
  const [expanded, setExpanded] = useState(false), [working, setWorking] = useState(''), [error, setError] = useState('');
  const [result, setResult] = useState(null), [upload, setUpload] = useState(null), [showPresentation, setShowPresentation] = useState(false);
  const [counts, setCounts] = useState({ undo: 0, redo: 0 });
  const history = useRef({ key: documentKey, values: [content], index: 0 }), controller = useRef(null), fileInput = useRef(null), mounted = useRef(true);
  const latest = useRef(null); latest.current = { content, title, documentKey, disabled };
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; controller.current?.abort(); }; }, []);
  useEffect(() => {
    controller.current?.abort(); controller.current = null; setWorking(''); setError(''); setResult(null); setUpload(null); setShowPresentation(false);
    history.current = { key: documentKey, values: [latest.current.content], index: 0 }; setCounts({ undo: 0, redo: 0 });
  }, [documentKey]);
  useEffect(() => {
    const state = history.current;
    if (state.values[state.index] !== content) {
      state.values = state.values.slice(0, state.index + 1); state.values.push(content); state.index++;
      let total = state.values.reduce((sum, value) => sum + value.length * 2, 0);
      while (state.values.length > 50 || (total > 8 * MAX_TEXT && state.values.length > 1)) { total -= state.values.shift().length * 2; state.index--; }
    }
    setCounts({ undo: state.index, redo: state.values.length - 1 - state.index });
  }, [content]);
  function restore(redo = false) {
    if (latest.current.disabled || history.current.key !== latest.current.documentKey) return;
    const state = history.current, index = state.index + (redo ? 1 : -1);
    if (index < 0 || index >= state.values.length) return;
    state.index = index; onChange(state.values[index]); setCounts({ undo: index, redo: state.values.length - 1 - index }); onRevealEditor?.();
    requestAnimationFrame(() => editorRef.current?.focus());
  }
  function format(command) {
    if (latest.current.disabled) return;
    const editor = editorRef.current;
    const source = latest.current.content.replace(/\r\n?/g, '\n');
    const next = formatted(source, editor?.selectionStart ?? source.length, editor?.selectionEnd ?? source.length, command);
    if (size(next.content) > MAX_TEXT) { setError('El documento admite hasta 1 MB.'); return; }
    onChange(next.content); onRevealEditor?.();
    requestAnimationFrame(() => { const current = editorRef.current; current?.focus(); current?.setSelectionRange(next.start, next.end); });
  }
  const keyboard = useRef(null); keyboard.current = { format, restore };
  useEffect(() => {
    const listener = event => {
      if (event.target !== editorRef.current || !(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (!['b', 'i', 'z', 'y'].includes(key)) return;
      event.preventDefault(); event.stopPropagation();
      if (key === 'b' || key === 'i') keyboard.current.format(key === 'b' ? 'bold' : 'italic');
      else keyboard.current.restore(key === 'y' || event.shiftKey);
    };
    window.addEventListener('keydown', listener, true); return () => window.removeEventListener('keydown', listener, true);
  }, [editorRef]);
  useEffect(() => { if (disabled) controller.current?.abort(); }, [disabled]);
  async function run(action) {
    if (latest.current.disabled || controller.current) return;
    if (action === 'convert' && !upload) { setError('Elige un documento para convertir.'); return; }
    if (action !== 'convert' && !latest.current.content.trim()) { setError('Escribe contenido Markdown antes de usar esta herramienta.'); return; }
    const snapshot = { ...latest.current }, abort = new AbortController(); controller.current = abort;
    const timeout = setTimeout(() => abort.abort(), 50000);
    setWorking(action); setError(''); setResult(null); setShowPresentation(false);
    try {
      let body, headers = { 'X-Requested-With': 'XMLHttpRequest' };
      if (action === 'convert') { body = new FormData(); body.append('action', action); body.append('file', upload); }
      else { headers['Content-Type'] = 'application/json'; body = JSON.stringify({ action, content: snapshot.content }); }
      const response = await fetch('/api/markdown-tools', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers, body, signal: abort.signal });
      let data; try { data = await response.json(); } catch { throw new Error('No se pudo leer la respuesta de la herramienta. Inténtalo de nuevo.'); }
      if (!response.ok || data?.ok !== true) throw new Error(typeof data?.error === 'string' ? data.error.slice(0, 500) : 'No se pudo completar la herramienta.');
      if (!mounted.current || latest.current.disabled || latest.current.documentKey !== snapshot.documentKey) return;
      if (action === 'present') {
        if (typeof data.html !== 'string' || size(data.html) > 5 * MAX_TEXT) throw new Error('La presentación no es válida o supera el límite permitido.');
        setResult({ action, html: data.html, snapshot }); setShowPresentation(true);
      } else if (action === 'convert' || action === 'lint-fix') {
        if (typeof data.markdown !== 'string' || size(data.markdown) > MAX_TEXT || data.markdown.includes('\0')) throw new Error('El Markdown convertido no es válido o supera el límite de 1 MB.');
        setResult({ action, markdown: data.markdown, issues: Array.isArray(data.issues) ? data.issues : [], filename: upload?.name, snapshot });
      } else {
        if (data.issues !== undefined && !Array.isArray(data.issues)) throw new Error('La herramienta no devolvió una revisión válida.');
        setResult({ action, issues: data.issues || [], snapshot });
      }
    } catch (cause) {
      if (mounted.current && latest.current.documentKey === snapshot.documentKey) setError(cause.name === 'AbortError' ? 'La operación se canceló o tardó demasiado. Tu documento no cambió.' : cause.message || 'No se pudo completar la herramienta.');
    } finally { clearTimeout(timeout); if (controller.current === abort) { controller.current = null; if (mounted.current) setWorking(''); } }
  }
  function selectUpload(file) {
    if (!file) return;
    if (!/\.(pdf|docx|pptx|xlsx|html?|csv|txt)$/i.test(file.name) || file.size === 0) { setError('Elige PDF, DOCX, PPTX, XLSX, HTML, CSV o TXT con contenido.'); return; }
    if (file.size > MAX_UPLOAD) { setError('El archivo admite hasta 8 MB.'); return; }
    setUpload(file); setError('');
  }
  const unchanged = result && result.snapshot.documentKey === documentKey && result.snapshot.content === content && result.snapshot.title === title;
  const issues = result?.issues || [];
  const filename = (title || 'presentacion').replace(/[^\p{L}\p{N}\-_ ]/gu, '').trim().slice(0, 100) || 'presentacion';
  return <div className="hmdt-root">
    <div className="hmdt-format" role="toolbar" aria-label="Formato Markdown">
      <button type="button" title="Deshacer (Ctrl+Z)" aria-label="Deshacer" disabled={disabled || history.current.key !== documentKey || !counts.undo} onClick={() => restore()}><Undo2 size={15} /></button>
      <button type="button" title="Rehacer (Ctrl+Mayús+Z)" aria-label="Rehacer" disabled={disabled || history.current.key !== documentKey || !counts.redo} onClick={() => restore(true)}><Redo2 size={15} /></button><span className="hmdt-divider" />
      {FORMATS.map(([command, label, Icon]) => <button type="button" key={command} title={label} aria-label={label} disabled={disabled} onMouseDown={event => event.preventDefault()} onClick={() => format(command)}><Icon size={15} /></button>)}
      <button type="button" className="hmdt-tools-toggle" aria-expanded={expanded} aria-controls="hmdt-panel" onClick={() => setExpanded(value => !value)}><Wand2 size={15} /><span>Herramientas</span><ChevronDown size={13} /></button>
    </div>
    {expanded && <div id="hmdt-panel" className="hmdt-panel">
      <div className="hmdt-actions"><button type="button" disabled={disabled || Boolean(working)} onClick={() => run('lint')}><CheckCheck size={15} />Revisar Markdown</button><button type="button" disabled={disabled || Boolean(working)} onClick={() => run('lint-fix')}><Wand2 size={15} />Preparar correcciones</button><button type="button" disabled={disabled || Boolean(working)} onClick={() => run('present')}><Presentation size={15} />Crear presentación</button><button type="button" disabled={disabled || Boolean(working)} onClick={() => onImport(TEMPLATE, 'Mi presentación')}>Plantilla de diapositivas</button></div>
      <p className="hmdt-privacy">Estas acciones procesan una copia temporal del contenido o archivo elegido en el servidor. El documento solo se guarda en tu navegador cuando pulsas Guardar.</p>
      <div className="hmdt-convert"><input ref={fileInput} type="file" hidden accept=".pdf,.docx,.pptx,.xlsx,.html,.htm,.csv,.txt" onChange={event => { selectUpload(event.target.files?.[0]); event.target.value = ''; }} /><button type="button" disabled={disabled || Boolean(working)} onClick={() => fileInput.current?.click()}><FileUp size={15} />Elegir documento</button><span title={upload?.name}>{upload?.name || 'PDF, Word, PowerPoint, Excel, HTML, CSV o TXT · Hasta 8 MB'}</span><button type="button" disabled={disabled || Boolean(working) || !upload} onClick={() => run('convert')}>Convertir a Markdown</button></div>
      <p className="hmdt-hint">Presentaciones: separa diapositivas con una línea --- entre bloques. Sin imágenes externas, inclusiones ni ejecución de código. La conversión no realiza OCR.</p>
      {working && <div className="hmdt-status" role="status">Procesando… <button type="button" onClick={() => controller.current?.abort()}>Cancelar</button></div>}
      {error && <p className="hmdt-error" role="alert">{error}</p>}
      {result && result.snapshot.documentKey === documentKey && <div className="hmdt-result">
        {result.action === 'lint' && <><p role="status">{issues.length ? `${issues.length} observaciones de estilo.` : 'No se encontraron problemas de estilo.'}</p>{!unchanged && <p className="hmdt-hint">El documento cambió desde la revisión. Vuelve a revisarlo para actualizar las líneas.</p>}</>}
        {(result.action === 'lint' || result.action === 'lint-fix') && issues.length > 0 && <ul className="hmdt-issues">{issues.slice(0, 300).map((issue, index) => <li key={index}><button type="button" disabled={disabled || !unchanged || !Number.isInteger(issue.line) || issue.line < 1} onClick={() => onGoToLine(issue.line)}><span>Línea {Number.isInteger(issue.line) ? issue.line : '?'}</span><strong>{String(issue.rule || 'Markdown').slice(0, 30)}</strong><span>{String(issue.message || '').slice(0, 300)}</span></button></li>)}</ul>}
        {(result.action === 'convert' || result.action === 'lint-fix') && <><div className="hmdt-result-head"><strong>{result.action === 'convert' ? 'Documento convertido' : 'Correcciones preparadas'}</strong><button type="button" disabled={disabled || (result.action === 'lint-fix' && !unchanged)} onClick={() => result.action === 'convert' ? onImport(result.markdown, (result.filename || 'Documento convertido').replace(/\.[^.]+$/, '').slice(0, 120)) : onReplace(result.markdown, result.snapshot)}>Aplicar al editor</button></div>{result.action === 'lint-fix' && !unchanged && <p className="hmdt-hint">El documento cambió. Prepara las correcciones de nuevo para conservar tus ediciones.</p>}<textarea className="hmdt-output" aria-label="Resultado Markdown" value={result.markdown} readOnly /><p className="hmdt-hint">Aplicar modifica el borrador. Revisa el resultado antes de guardarlo.</p></>}
        {result.action === 'present' && <><div className="hmdt-result-head"><strong>Presentación de Presenterm</strong><div><button type="button" onClick={() => setShowPresentation(value => !value)}>{showPresentation ? 'Ocultar vista' : 'Ver presentación'}</button><button type="button" onClick={() => download(result.html, `${filename}.html`)}><Download size={14} />Descargar HTML</button></div></div>{!unchanged && <p className="hmdt-hint">La presentación corresponde a la versión enviada, anterior a tus últimos cambios.</p>}{showPresentation && <iframe title="Presentación Markdown" sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={presentationFrame(result.html)} className="hmdt-presentation" />}</>}
      </div>}
    </div>}
  </div>;
}
