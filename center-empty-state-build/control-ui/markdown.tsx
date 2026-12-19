'use client';
/* Adapted from Control UI Markdown, MIT © 2026 Damien Schneider.
 * https://github.com/damien-schneider/control-ui — see LICENSE.
 * Hashcod uses scoped CSS and native elements instead of the registry's theme primitives.
 */
import React from 'react';
import { Streamdown, defaultRemarkPlugins, defaultRehypePlugins } from 'streamdown';
import type { Components } from 'streamdown';
import type { PluggableList } from 'unified';
import MarkdownCodeHighlight, { MarkdownHighlightBudget } from '../MarkdownCodeHighlight.tsx';
import remarkMark from '../remark-mark.js';
import remarkMath from 'remark-math';
import { remarkBoundedMath } from '../math-safe.js';
import { MathFormula, MathLiteral } from '../MarkdownMath.tsx';

function safeHref(value: unknown) {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value, window.location.href);
    return ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url.href : undefined;
  } catch { return undefined; }
}
function MarkdownCode({ className, children, 'data-block': block, 'data-math-kind': mathKind }: { className?: string; children?: React.ReactNode; 'data-block'?: unknown; 'data-math-kind'?: string; [key: string]: any }) {
  const lang = /language-([\w-]+)/.exec(className || '')?.[1];
  const value = String(children ?? '');
  if ((mathKind === 'display' || mathKind === 'inline') && lang === `math-${mathKind}`) return <MathFormula value={value} displayMode={mathKind === 'display'} />;
  if (mathKind === 'literal' && lang === 'math-literal') return <MathLiteral value={value} />;
  if (!block && !lang && !value.includes('\n')) return <code>{children}</code>;
  return <MarkdownCodeHighlight code={value} language={lang} />;
}
const remarkPlugins: PluggableList = [...Object.values(defaultRemarkPlugins), [remarkMath, { singleDollarTextMath: true }], remarkBoundedMath, remarkMark];
const largeDocumentRemarkPlugins: PluggableList = [...Object.values(defaultRemarkPlugins), remarkMark];
const rehypePlugins: PluggableList = Object.values(defaultRehypePlugins).filter(plugin => plugin !== defaultRehypePlugins.raw).map(plugin => plugin === defaultRehypePlugins.sanitize ? [plugin[0], { ...plugin[1], tagNames: [...plugin[1].tagNames, 'mark'], attributes: { ...plugin[1].attributes, code: [...(plugin[1].attributes?.code || []), ['dataMathKind', 'inline', 'display', 'literal']] } }] : plugin);
const singleMarkdownBlock = (content: string) => [content];
function denseManualMarks(content: unknown) {
  if (typeof content !== 'string') return false;
  let offset = 0, count = 0;
  while ((offset = content.indexOf('==', offset)) !== -1) { if (++count > 4000) return true; offset += 2; }
  return false;
}
const markdownComponents: Components = {
  code: MarkdownCode,
  strong: ({ children }) => <strong>{children}</strong>,
  em: ({ children }) => <em>{children}</em>,
  a: ({ href, children }) => <a href={safeHref(href)} target="_blank" rel="noopener noreferrer">{children}</a>,
  img: ({ alt }) => <span className="hmd-image-note">[Imagen externa bloqueada{alt ? `: ${alt}` : ''}]</span>,
  input: ({ checked }) => <input type="checkbox" checked={Boolean(checked)} readOnly aria-label="Tarea" />,
};
export function Markdown({ content, mode = 'static', className = '', ...props }: { content?: string; mode?: 'static' | 'streaming'; className?: string; [key: string]: any }) {
  const bounded = typeof content === 'string' && content.length <= 128 * 1024 && new TextEncoder().encode(content).length <= 128 * 1024;
  return <div data-control-ui="markdown" data-control-family="markdown" data-slot="root" className={`hmd-markdown ${className}`} {...props}><MarkdownHighlightBudget.Provider value={bounded}><div data-control-ui="markdown" data-slot="flow">{!bounded && content?.includes('$') && <p className="hmdm-doc-limit" role="status">Fórmulas sin componer en documento extenso (más de 128 KB). El LaTeX se conserva.</p>}<Streamdown mode={mode} parseIncompleteMarkdown={mode === 'streaming'} controls={false} components={markdownComponents} remarkPlugins={bounded ? remarkPlugins : largeDocumentRemarkPlugins} rehypePlugins={rehypePlugins} parseMarkdownIntoBlocksFn={denseManualMarks(content) || content?.includes('$') ? singleMarkdownBlock : undefined} skipHtml className="cui-markdown-streamdown">{content}</Streamdown></div></MarkdownHighlightBudget.Provider></div>;
}
