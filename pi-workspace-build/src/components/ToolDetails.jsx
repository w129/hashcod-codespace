// Structured tool details (PI-Desktop's ToolDetails.tsx + tool-presentation): blocks arrive with a semantic role, this layer renders them
// with the translated headings, copy affordance and click-to-open wiring. Presentations cover this engine's tools only.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { IconCheck, IconCircleAlert, IconCopy, IconInfo } from './icons';
import { TooltipButton } from './ui';
import { useCopy } from './ChatMarkdown';
import { actions, filesOf, useApp } from '../store';
import { cx } from './ChatModel';

const BLOCK_LABEL_KEYS = { content: 'chat.toolBlockContent', written: 'chat.toolBlockWritten', command: 'chat.toolBlockCommand', diff: 'chat.toolBlockDiff', files: 'chat.toolBlockFiles', matches: 'chat.toolBlockMatches', details: 'chat.toolBlockDetails', error: 'chat.toolBlockError', output: 'chat.toolOutput', input: 'chat.toolInput' };
const MAX_CHARS = 20000, MAX_ROWS = 200;

/** call + result -> blocks: {role, kind:'code'|'diff'|'files'|'matches'|'note', ...}. `hideSummaryArg`: the row head already shows the path/query. */
export function buildToolPresentation(call, result) {
  const input = call.input || {}, out = result ? String(result.content ?? '') : '', blocks = [];
  const failed = result?.isError;
  const code = (role, text, extra = {}) => { const clipped = text.length > MAX_CHARS; blocks.push({ role, kind: 'code', text: clipped ? text.slice(0, MAX_CHARS) : text, hidden: clipped ? text.length - MAX_CHARS : 0, ...extra }); };
  if (!failed) {
    switch (call.name) {
      case 'read_file': if (out) code('content', out); break;
      case 'write_file': if (input.content) code('written', String(input.content)); break;
      case 'edit_file': {
        const lines = [...String(input.old ?? '').split('\n').map(text => ({ type: 'del', text })), ...String(input.new ?? '').split('\n').map(text => ({ type: 'add', text }))];
        blocks.push({ role: 'diff', kind: 'diff', lines: lines.slice(0, MAX_ROWS), hidden: Math.max(0, lines.length - MAX_ROWS), copy: lines.map(l => (l.type === 'add' ? '+' : '-') + l.text).join('\n') });
        break;
      }
      case 'list_files': { const paths = out.split('\n').map(l => l.replace(/ \(\d+ car\.\)$/, '')).filter(p => p && /[./]|\w/.test(p) && !/^El proyecto no tiene/.test(p)); if (paths.length) blocks.push({ role: 'files', kind: 'files', paths: paths.slice(0, MAX_ROWS), hidden: Math.max(0, paths.length - MAX_ROWS) }); break; }
      case 'search': {
        const groups = new Map(); let count = 0;
        for (const line of out.split('\n')) { const m = /^(.+?):(\d+): (.*)$/.exec(line); if (!m) continue; count += 1; if (count > MAX_ROWS) continue; (groups.get(m[1]) || groups.set(m[1], []).get(m[1])).push({ line: Number(m[2]), text: m[3] }); }
        if (count) blocks.push({ role: 'matches', kind: 'matches', groups: [...groups].map(([path, lines]) => ({ path, lines })), hidden: Math.max(0, count - MAX_ROWS) });
        else if (out) blocks.push({ role: 'details', kind: 'note', text: out });
        break;
      }
      case 'delegate': if (input.task) code('input', String(input.task)); if (out) code('output', out); break;
      default: break;
    }
  } else if (out) blocks.push({ role: 'error', kind: 'note', text: out });
  return blocks;
}

export function toolChips(call, result) {
  if (!result || result.isError) return [];
  const out = String(result.content ?? ''), chips = [];
  if (call.name === 'search') { const n = out.split('\n').filter(l => /^.+?:\d+: /.test(l)).length; if (n) chips.push({ role: 'matches', count: n }); }
  else if (call.name === 'list_files') { const n = out.split('\n').filter(l => / \(\d+ car\.\)$/.test(l)).length; if (n) chips.push({ role: 'files', count: n }); }
  else if (call.name === 'edit_file') { const m = /\((\d+) cambio/.exec(out); if (m) chips.push({ role: 'replacements', count: Number(m[1]) }); }
  if (/\(recortado: \d+ caracteres más\)/.test(out)) chips.push({ role: 'truncated' });
  return chips;
}

function blockCopyText(block) {
  switch (block.kind) {
    case 'code': return block.text;
    case 'diff': return block.copy;
    case 'files': return block.paths.join('\n');
    case 'matches': return block.groups.flatMap(g => g.lines.map(l => `${g.path}:${l.line}: ${l.text}`)).join('\n');
    default: return block.text;
  }
}

function BlockHead({ label, copy }) {
  const { copied, copy: run } = useCopy();
  const { t } = useTranslation();
  return (
    <div className="tool-row-section-head">
      <span>{label}</span>
      <TooltipButton className={cx('tool-row-copy', copied && 'copied')} tooltip={copied ? t('chat.copied') : t('chat.copy')} ariaLabel={`${t('chat.copy')} ${label}`} onClick={() => run(copy)}>
        {copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
      </TooltipButton>
    </div>
  );
}

function MoreNote({ hidden }) {
  const { t } = useTranslation();
  return hidden > 0 ? <div className="tool-block-more">{t('chat.toolBlockMore', { count: hidden })}</div> : null;
}

/** A path that exists in the conversation's files opens in the Files tab; anything else is plain text. */
function PathItem({ path, className, linkedClass }) {
  const { t } = useTranslation();
  const exists = useApp(s => Object.prototype.hasOwnProperty.call(filesOf(s), path));
  return exists
    ? <TooltipButton type="button" className={`${className} ${linkedClass}`} tooltip={t('chat.previewFile')} onClick={() => actions.setOpenFile(path)}>{path}</TooltipButton>
    : <span className={className}>{path}</span>;
}

function BlockBody({ block }) {
  switch (block.kind) {
    case 'code': return <><pre className="tool-row-content">{block.text}</pre><MoreNote hidden={block.hidden} /></>;
    case 'diff': return (
      <div className="tool-diff">
        <div className="diff-hunk">
          {block.lines.map((line, index) => (
            <div className={cx('diff-line', line.type)} key={index}>
              <span className="diff-line-sign" aria-hidden>{line.type === 'add' ? '+' : '−'}</span>
              <span className="diff-line-text">{line.text}</span>
            </div>
          ))}
        </div>
        <MoreNote hidden={block.hidden} />
      </div>
    );
    case 'files': return (
      <>
        <div className="tool-file-list">{block.paths.map((path, i) => <PathItem key={`${path}-${i}`} path={path} className="tool-file-item" linkedClass="is-linked" />)}</div>
        <MoreNote hidden={block.hidden} />
      </>
    );
    case 'matches': return (
      <>
        <div className="tool-match-list">
          {block.groups.map((group, index) => (
            <div className="tool-match-group" key={`${group.path}-${index}`}>
              <PathItem path={group.path} className="tool-match-path" linkedClass="is-linked" />
              {group.lines.map((line, i) => (
                <div className="tool-match-line" key={`${line.line}-${i}`}>
                  <span className="tool-match-line-no">{line.line}</span>
                  <span className="tool-match-line-text">{line.text}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
        <MoreNote hidden={block.hidden} />
      </>
    );
    default: return (
      <div className={cx('tool-note', block.role === 'error' && 'is-error')}>
        {block.role === 'error' ? <IconCircleAlert size={13} /> : <IconInfo size={13} />}
        <span className="tool-note-text">{block.text}</span>
      </div>
    );
  }
}

export function ToolDetailBlocks({ blocks }) {
  const { t } = useTranslation();
  return (
    <>
      {blocks.map((block, index) => {
        const label = t(BLOCK_LABEL_KEYS[block.role]);
        return (
          <section className="tool-block" key={`${block.role}-${index}`}>
            <BlockHead label={label} copy={blockCopyText(block)} />
            <BlockBody block={block} />
          </section>
        );
      })}
    </>
  );
}

const CHIP_LABEL_KEYS = { matches: 'chat.toolChipMatches', files: 'chat.toolChipFiles', replacements: 'chat.toolChipReplacements', truncated: 'chat.toolChipTruncated' };

/** Collapsed-row outcome badges: hit counts, truncation. */
export function ToolChips({ chips }) {
  const { t } = useTranslation();
  if (!chips.length) return null;
  return <span className="tool-row-chips">{chips.map(chip => <span className="tool-chip" key={chip.role}>{t(CHIP_LABEL_KEYS[chip.role], chip.count !== undefined ? { count: chip.count } : undefined)}</span>)}</span>;
}
