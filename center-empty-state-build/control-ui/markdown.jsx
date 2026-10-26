'use client';
/* Adapted from Control UI Markdown, MIT © 2026 Damien Schneider.
 * https://github.com/damien-schneider/control-ui — see LICENSE.
 * Hashcod uses scoped CSS and native elements instead of the registry's theme primitives.
 */
import React from 'react';
import { Streamdown } from 'streamdown';

function safeHref(value) {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value, window.location.href);
    return ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url.href : undefined;
  } catch { return undefined; }
}
function MarkdownCode({ className, children }) {
  const lang = /language-([\w-]+)/.exec(className || '')?.[1];
  const value = String(children ?? '');
  if (!lang && !value.includes('\n')) return <code>{children}</code>;
  return <span className="hmd-code"><span className="hmd-code-language">{lang || 'texto'}</span><code className={className}>{lang === 'diff' ? value.split('\n').map((line, index) => <span key={index} className={line.startsWith('+') ? 'hmd-diff-add' : line.startsWith('-') ? 'hmd-diff-remove' : undefined}>{line}{'\n'}</span>) : children}</code></span>;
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
  return <div data-control-ui="markdown" data-control-family="markdown" data-slot="root" className={`hmd-markdown ${className}`} {...props}><div data-control-ui="markdown" data-slot="flow"><Streamdown mode={mode} parseIncompleteMarkdown={mode === 'streaming'} controls={false} components={markdownComponents} skipHtml className="cui-markdown-streamdown">{content}</Streamdown></div></div>;
}
