// Markdown for assistant prose (PI-Desktop's Markdown.tsx / MarkdownTable.tsx): react-markdown + remark-gfm, copyable code blocks,
// tables wrapped in the `.markdown-table` toolbar (copy as Markdown, export CSV). No syntax highlighter, math, mermaid or media.
import React, { isValidElement, memo, useCallback, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useTranslation } from 'react-i18next';
import { IconCheck, IconCopy, IconDownload } from './icons';
import { TooltipButton } from './ui';
import { toast } from '../store';

export function useCopy() {
  const [copied, setCopied] = useState(false);
  const timer = (useRef as (initial?: number) => { current: number })();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = useCallback((text: string) => {
    Promise.resolve(navigator.clipboard?.writeText(text)).then(() => { setCopied(true); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setCopied(false), 1500); }).catch(() => {});
  }, []);
  return { copied, copy };
}

function extractCode(children) {
  const element = Array.isArray(children) ? children.find(child => isValidElement(child)) : children;
  if (!isValidElement(element)) return null;
  const { className = '', children: raw } = element.props as { className?: string; children?: any };
  const lang = /language-(\S+)/.exec(typeof className === 'string' ? className : '')?.[1] || '';
  const code = typeof raw === 'string' ? raw : Array.isArray(raw) && raw.every(p => typeof p === 'string') ? raw.join('') : null;
  return code === null ? null : { code: code.replace(/\n$/, ''), lang };
}

function CodeBlock({ code, lang }) {
  const { t } = useTranslation();
  const { copied, copy } = useCopy();
  return (
    <div className="code-block">
      <div className="code-block-head">
        <span className="code-block-lang">{lang || 'text'}</span>
        <TooltipButton className={`code-copy-btn ${copied ? 'copied' : ''}`} tooltip={copied ? t('chat.copied') : t('chat.copy')} ariaLabel={t('chat.copy')} onClick={() => copy(code)}>
          {copied ? <IconCheck size={13} /> : <IconCopy size={13} />}
        </TooltipButton>
      </div>
      <pre><code>{code}</code></pre>
    </div>
  );
}

const textOf = node => (node.type === 'text' ? node.value : (node.children || []).map(textOf).join(''));
function tableRows(node) {
  const rows = [];
  const walk = n => { if (n.tagName === 'tr') rows.push((n.children || []).filter(c => c.tagName === 'th' || c.tagName === 'td').map(c => textOf(c).replace(/\s+/g, ' ').trim())); else (n.children || []).forEach(walk); };
  walk(node);
  return rows;
}
const toMarkdown = rows => rows.map((r, i) => `| ${r.join(' | ')} |${i === 0 ? `\n| ${r.map(() => '---').join(' | ')} |` : ''}`).join('\n');
const toCsv = rows => rows.map(r => r.map(c => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\n');

function MarkdownTable({ node, children, ...rest }) {
  const { t } = useTranslation();
  const rows = tableRows(node);
  const copy = async () => { try { await navigator.clipboard.writeText(toMarkdown(rows)); toast(t('chat.tableCopied'), 'success'); } catch { toast(t('chat.tableCopyFailed'), 'error'); } };
  const download = () => {
    const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' })), link = document.createElement('a');
    link.href = url; link.download = 'table.csv'; document.body.append(link); link.click(); link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="markdown-table">
      <div className="markdown-table-actions" role="group" aria-label={t('chat.tableActions')}>
        <TooltipButton type="button" className="icon-btn" tooltip={t('chat.copyTableMarkdown')} onClick={() => void copy()}><IconCopy size={14} /></TooltipButton>
        <TooltipButton type="button" className="icon-btn" tooltip={t('chat.exportTableCsv')} onClick={download}><IconDownload size={14} /></TooltipButton>
      </div>
      <div className="table-wrap"><table {...rest}>{children}</table></div>
    </div>
  );
}

const components = {
  pre: ({ node: _node, children, ...rest }) => { const info = extractCode(children); return info ? <CodeBlock code={info.code} lang={info.lang} /> : <pre {...rest}>{children}</pre>; },
  table: MarkdownTable,
  a: ({ node: _node, href, children, ...rest }) => <a {...rest} href={href} target="_blank" rel="noreferrer noopener">{children}</a>,
};
const plugins = [remarkGfm];

export const Markdown = memo(function Markdown({ source }: { source: string }) {
  return <ReactMarkdown remarkPlugins={plugins} components={components}>{source}</ReactMarkdown>;
});
