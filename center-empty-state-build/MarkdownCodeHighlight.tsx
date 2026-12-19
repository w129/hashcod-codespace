import React, { createContext, memo, useContext } from 'react';
import { Highlight } from 'prism-react-renderer';
import { MarkdownPrism } from './markdown-highlight-prism.js';
import { splitUnifiedDiff } from './git-split-diff.js';
import './markdown-code-highlight.css';

const aliases = { js: 'javascript', ts: 'typescript', py: 'python', sh: 'bash', shell: 'bash', yml: 'yaml', html: 'markup', xml: 'markup', csharp: 'csharp', 'c++': 'cpp' };
export const MarkdownHighlightBudget = createContext(true);
const theme = { plain: { color: '#24292f', backgroundColor: 'transparent' }, styles: [
  { types: ['comment', 'prolog', 'doctype', 'cdata'], style: { color: '#57606a' } },
  { types: ['keyword', 'atrule', 'tag', 'deleted'], style: { color: '#b42338' } },
  { types: ['string', 'char', 'attr-value', 'inserted'], style: { color: '#116329' } },
  { types: ['function', 'class-name', 'selector'], style: { color: '#6639a6' } },
  { types: ['number', 'boolean', 'constant', 'property', 'attr-name'], style: { color: '#075985' } },
  { types: ['operator', 'punctuation'], style: { color: '#424a53' } },
] };
function DiffParts({ parts, fallback }) { return parts ? parts.map((part, index) => part.changed ? <strong key={index} className="hmdc-word-change">{part.text}</strong> : <React.Fragment key={index}>{part.text}</React.Fragment>) : fallback; }
function DiffView({ value }) {
  const rows: any[] = splitUnifiedDiff(value);
  if (!rows) return <><p className="hmdc-limit">Diff grande: vista unificada para mantener la edición fluida.</p><pre className="hmdc-unified"><code>{value}</code></pre></>;
  return <div className="hmdc-diff-scroll"><table className="hmdc-diff" aria-label="Cambios lado a lado"><colgroup><col className="hmdc-number-column" /><col /><col className="hmdc-number-column" /><col /></colgroup><thead><tr><th colSpan={2}>Anterior −</th><th colSpan={2}>Actual +</th></tr></thead><tbody>{rows.map((row, index) => row.type === 'meta' ? <tr key={index} className="hmdc-meta"><td colSpan={4}>{row.text}</td></tr> : <tr key={index}><td className="hmdc-number">{row.beforeNumber}</td><td className={row.type === 'change' ? 'hmdc-removed' : ''}><code><DiffParts parts={row.inline?.before} fallback={row.before ?? ''} /></code></td><td className="hmdc-number">{row.afterNumber}</td><td className={row.type === 'change' ? 'hmdc-added' : ''}><code><DiffParts parts={row.inline?.after} fallback={row.after ?? ''} /></code></td></tr>)}</tbody></table></div>;
}
function MarkdownCodeHighlight({ code, language }) {
  const documentBudget = useContext(MarkdownHighlightBudget);
  const value = typeof code === 'string' ? code : '';
  const requested = typeof language === 'string' ? language.toLowerCase().slice(0, 40) : 'text';
  const normalized = Object.hasOwn(aliases, requested) ? aliases[requested] : requested || 'text';
  if (!documentBudget) return <div className="hmdc-block" data-language={normalized}><div className="hmdc-language">{normalized} · Código sin colorear en documento extenso</div><pre className="hmdc-pre"><code>{value}</code></pre></div>;
  if (normalized === 'diff' || normalized === 'patch') return <div className="hmdc-block" data-language="diff"><div className="hmdc-language">diff · cambios resaltados</div><DiffView value={value} /></div>;
  const supported = Object.hasOwn(MarkdownPrism.languages, normalized) && typeof MarkdownPrism.languages[normalized] === 'object' && MarkdownPrism.languages[normalized] !== null;
  const bounded = value.length <= 16 * 1024 && new TextEncoder().encode(value).length <= 16 * 1024 && value.split('\n').length <= 400;
  if (!bounded || !supported) return <div className="hmdc-block" data-language={normalized}><div className="hmdc-language">{normalized}{!bounded ? ' · bloque grande, texto sin tokenizar' : ' · texto'}</div><pre className="hmdc-pre"><code>{value}</code></pre></div>;
  return <div className="hmdc-block" data-language={normalized}><div className="hmdc-language">{normalized} · Prism</div><Highlight prism={MarkdownPrism} code={value} language={normalized} theme={theme}>{({ tokens, getTokenProps }) => <pre className="hmdc-pre"><code>{tokens.map((line, lineIndex) => <React.Fragment key={lineIndex}>{line.map((token, tokenIndex) => <span key={tokenIndex} {...getTokenProps({ token })} />)}{lineIndex < tokens.length - 1 ? '\n' : ''}</React.Fragment>)}</code></pre>}</Highlight></div>;
}
export default memo(MarkdownCodeHighlight);
