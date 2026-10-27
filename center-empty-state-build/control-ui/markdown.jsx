'use client';
/* Adapted from Control UI Markdown, MIT © 2026 Damien Schneider.
 * https://github.com/damien-schneider/control-ui — see LICENSE.
 * Hashcod uses scoped CSS and native elements instead of the registry's theme primitives.
 */
import React from 'react';
import { Streamdown, defaultRemarkPlugins, defaultRehypePlugins } from 'streamdown';
import MarkdownCodeHighlight, { MarkdownHighlightBudget } from '../MarkdownCodeHighlight.jsx';
import remarkMark from '../remark-mark.js';

function safeHref(value) {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value, window.location.href);
    return ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url.href : undefined;
  } catch { return undefined; }
}
function MarkdownCode({ className, children, 'data-block': block }) {
  const lang = /language-([\w-]+)/.exec(className || '')?.[1];
  const value = String(children ?? '');
  if (!block && !lang && !value.includes('\n')) return <code>{children}</code>;
  return <MarkdownCodeHighlight code={value} language={lang} />;
}
const remarkPlugins = [...Object.values(defaultRemarkPlugins), remarkMark];
const rehypePlugins = Object.values(defaultRehypePlugins).map(plugin => plugin === defaultRehypePlugins.sanitize ? [plugin[0], { ...plugin[1], tagNames: [...plugin[1].tagNames, 'mark'] }] : plugin);
const singleMarkdownBlock = content => [content];
function denseManualMarks(content) {
  if (typeof content !== 'string') return false;
  let offset = 0, count = 0;
  while ((offset = content.indexOf('==', offset)) !== -1) { if (++count > 4000) return true; offset += 2; }
  return false;
}
const markdownComponents = {
  code: MarkdownCode,
  strong: ({ children }) => <strong>{children}</strong>,
  em: ({ children }) => <em>{children}</em>,
  a: ({ href, children }) => <a href={safeHref(href)} target="_blank" rel="noopener noreferrer">{children}</a>,
  img: ({ alt }) => <span className="hmd-image-note">[Imagen externa bloqueada{alt ? `: ${alt}` : ''}]</span>,
  input: ({ checked }) => <input type="checkbox" checked={Boolean(checked)} readOnly aria-label="Tarea" />,
};
export function Markdown({ content, mode = 'static', className = '', ...props }) {
  const bounded = typeof content === 'string' && content.length <= 128 * 1024 && new TextEncoder().encode(content).length <= 128 * 1024;
  return <div data-control-ui="markdown" data-control-family="markdown" data-slot="root" className={`hmd-markdown ${className}`} {...props}><MarkdownHighlightBudget.Provider value={bounded}><div data-control-ui="markdown" data-slot="flow"><Streamdown mode={mode} parseIncompleteMarkdown={mode === 'streaming'} controls={false} components={markdownComponents} remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} parseMarkdownIntoBlocksFn={denseManualMarks(content) ? singleMarkdownBlock : undefined} skipHtml className="cui-markdown-streamdown">{content}</Streamdown></div></MarkdownHighlightBudget.Provider></div>;
}
