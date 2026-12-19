import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Highlight } from 'prism-react-renderer';
import type { PrismTheme } from 'prism-react-renderer';
import { MarkdownPrism } from '../markdown-highlight-prism.js';
import ViewerShell from './ViewerShell.tsx';
import './viewers.css';
import { CodeViewIcon } from './icons.tsx';

// Code viewer for received source/data files (JSON, JS, Python, YAML…). Highlighting is the platform's
// Control UI Markdown setup (prism-react-renderer + the vendored Prism grammars in
// markdown-highlight-prism.js) with the same light token palette, so code reads identically to code
// blocks elsewhere on the platform. The file arrives as text/plain from the API (never executed).
const LANGUAGES = {
  json: 'json', jsonc: 'json', json5: 'json', geojson: 'json', ndjson: 'json', webmanifest: 'json',
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'jsx', ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'tsx',
  py: 'python', pyi: 'python', rb: 'ruby', go: 'go', rs: 'rust', java: 'java', kt: 'kotlin', kts: 'kotlin', swift: 'swift',
  c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hpp: 'cpp', cs: 'clike', php: 'clike', dart: 'clike', scala: 'clike', groovy: 'clike', gradle: 'clike', sol: 'clike',
  sh: 'bash', bash: 'bash', zsh: 'bash', fish: 'bash', env: 'bash', sql: 'sql', graphql: 'graphql', gql: 'graphql',
  yaml: 'yaml', yml: 'yaml', md: 'markdown', mdx: 'markdown', markdown: 'markdown',
  html: 'markup', htm: 'markup', xml: 'markup', svg: 'markup', vue: 'markup', svelte: 'markup',
  css: 'css', scss: 'css', sass: 'css', less: 'css', coffee: 'coffeescript',
};
const NAMES = { dockerfile: 'bash', makefile: 'bash', procfile: 'bash', '.env': 'bash' };
const LABELS = { json: 'JSON', javascript: 'JavaScript', jsx: 'JSX', typescript: 'TypeScript', tsx: 'TSX', python: 'Python', ruby: 'Ruby', go: 'Go', rust: 'Rust', java: 'Java', kotlin: 'Kotlin', swift: 'Swift', c: 'C', cpp: 'C++', clike: 'Código', bash: 'Shell', sql: 'SQL', graphql: 'GraphQL', yaml: 'YAML', markdown: 'Markdown', markup: 'HTML / XML', css: 'CSS', coffeescript: 'CoffeeScript', plain: 'Texto' };
const theme: PrismTheme = { plain: { color: '#24292f', backgroundColor: 'transparent' }, styles: [
  { types: ['comment', 'prolog', 'doctype', 'cdata'], style: { color: '#57606a', fontStyle: 'italic' } },
  { types: ['keyword', 'atrule', 'tag', 'deleted', 'important'], style: { color: '#b42338' } },
  { types: ['string', 'char', 'attr-value', 'inserted', 'url'], style: { color: '#116329' } },
  { types: ['function', 'class-name', 'selector'], style: { color: '#6639a6' } },
  { types: ['number', 'boolean', 'constant', 'property', 'attr-name', 'variable'], style: { color: '#075985' } },
  { types: ['operator', 'punctuation'], style: { color: '#424a53' } },
] };
const TOKENIZE_MAX_BYTES = 400 * 1024;
const TOKENIZE_MAX_LINES = 12000;

export function languageFor(name) {
  const lower = String(name || '').toLowerCase();
  if (NAMES[lower]) return NAMES[lower];
  const ext = lower.includes('.') ? lower.split('.').pop() : '';
  const lang = LANGUAGES[ext];
  return lang && MarkdownPrism.languages[lang] ? lang : 'plain';
}

function jsonCheck(text) {
  try { return { ok: true, pretty: JSON.stringify(JSON.parse(text), null, 2) }; } catch (error) {
    const pos = /position (\d+)/.exec(error.message);
    const line = pos ? text.slice(0, Number(pos[1])).split('\n').length : null;
    return { ok: false, message: line ? `JSON no válido cerca de la línea ${line}.` : 'JSON no válido.' };
  }
}

export default function CodeViewer({ file, src, downloadHref, onClose }) {
  const [state, setState] = useState({ status: 'loading', text: '', error: '' });
  const [wrap, setWrap] = useState(false);
  const [formatted, setFormatted] = useState(false);
  const [query, setQuery] = useState('');
  const [current, setCurrent] = useState(0);
  const [copied, setCopied] = useState(false);
  const scrollRef = useRef(null);
  const language = languageFor(file.name);

  useEffect(() => {
    const ctrl = new AbortController();
    fetch(src, { credentials: 'same-origin', signal: ctrl.signal })
      .then(r => { if (!r.ok) throw new Error('No se pudo abrir el archivo.'); return r.text(); })
      .then(text => setState({ status: 'ready', text, error: '' }))
      .catch(e => { if (e.name !== 'AbortError') setState({ status: 'error', text: '', error: e.message || 'No se pudo abrir el archivo.' }); });
    return () => ctrl.abort();
  }, [src]);

  const json = useMemo(() => (language === 'json' && state.status === 'ready' ? jsonCheck(state.text) : null), [language, state]);
  const shown = formatted && json?.ok ? json.pretty : state.text;
  const lines = useMemo(() => shown.split('\n'), [shown]);
  const tokenize = shown.length <= TOKENIZE_MAX_BYTES && lines.length <= TOKENIZE_MAX_LINES && language !== 'plain';
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const out = [];
    lines.forEach((line, i) => { if (line.toLowerCase().includes(q)) out.push(i); });
    return out;
  }, [lines, query]);
  const matchSet = useMemo(() => new Set(matches), [matches]);

  useEffect(() => { setCurrent(0); }, [query, formatted]);
  useEffect(() => {
    if (!matches.length) return;
    scrollRef.current?.querySelector(`[data-line="${matches[current]}"]`)?.scrollIntoView({ block: 'center' });
  }, [current, matches]);

  async function copy() {
    try { await navigator.clipboard.writeText(shown); } catch { /* clipboard blocked: nothing else to do */ }
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }

  const renderLine = (content, i) => <div key={i} data-line={i} className="hcv-line" data-match={matchSet.has(i) || undefined} data-current={matches[current] === i || undefined}>
    <span className="hcv-num" aria-hidden="true">{i + 1}</span>
    <span className="hcv-code">{content}{'\n'}</span>
  </div>;

  const subtitle = [file.path || '', LABELS[language] || 'Texto', state.status === 'ready' ? `${lines.length} ${lines.length === 1 ? 'línea' : 'líneas'}` : ''].filter(Boolean).join(', ');

  return <ViewerShell label={`Visor de código: ${file.name}`} icon={<CodeViewIcon />} title={file.name} subtitle={subtitle} onClose={onClose}
    actions={<>
      <button type="button" className="hsv-btn" onClick={copy} disabled={state.status !== 'ready'} aria-label={copied ? 'Código copiado' : 'Copiar código'}>{copied ? 'Copiado' : 'Copiar'}</button>
      <a className="hsv-btn hsv-btn--primary" href={downloadHref} download={file.name}>Descargar</a>
    </>}>
    <div className="hcv-toolbar">
      <label className="hcv-search">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" /></svg>
        <input type="search" value={query} placeholder="Buscar en el archivo" aria-label="Buscar en el archivo" onChange={e => setQuery(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && matches.length) { e.preventDefault(); setCurrent(c => (c + (e.shiftKey ? matches.length - 1 : 1)) % matches.length); } }} />
        {query.trim() && <span className="hcv-count" aria-live="polite">{matches.length ? `${current + 1} de ${matches.length}` : 'Sin resultados'}</span>}
      </label>
      <div className="hcv-toggles">
        {json && <span className="hcv-badge" data-ok={json.ok}>{json.ok ? 'JSON válido' : json.message}</span>}
        {json?.ok && <button type="button" className="hsv-btn" aria-pressed={formatted} onClick={() => setFormatted(v => !v)}>{formatted ? 'Ver original' : 'Formatear'}</button>}
        <button type="button" className="hsv-btn" aria-pressed={wrap} onClick={() => setWrap(v => !v)}>{wrap ? 'Sin ajuste' : 'Ajustar líneas'}</button>
      </div>
    </div>
    {state.status === 'loading' && <div className="hsv-state" role="status"><span className="hsv-spinner" aria-hidden="true" />Abriendo {file.name}…</div>}
    {state.status === 'error' && <div className="hsv-state" role="alert">{state.error}</div>}
    {state.status === 'ready' && <div ref={scrollRef} className="hcv-scroll" data-wrap={wrap} tabIndex={0} aria-label={`Contenido de ${file.name}`}>
      {!tokenize && language !== 'plain' && <p className="hcv-note">Archivo grande: se muestra sin colores para que el visor siga fluido.</p>}
      <pre className="hcv-pre"><code>{tokenize
        ? <Highlight prism={MarkdownPrism} code={shown} language={language} theme={theme}>
          {({ tokens, getTokenProps }) => tokens.map((line, i) => renderLine(line.map((token, k) => <span key={k} {...getTokenProps({ token })} />), i))}
        </Highlight>
        : lines.map((line, i) => renderLine(line, i))}</code></pre>
    </div>}
  </ViewerShell>;
}
