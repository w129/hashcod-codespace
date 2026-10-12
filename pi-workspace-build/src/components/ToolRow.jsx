// One tool call (PI-Desktop's features/chat/transcript/ToolRow.tsx): head button (icon, action, summary, chips, status) + collapsible details.
import React, { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { IconBot, IconChevronRight, IconCircleAlert, IconFileText, IconFolder, IconListChecks, IconPencil, IconSearch, IconTerminal, IconWrench, IconGlobe, IconBranch } from './icons';
import { TooltipButton } from './ui';
import { actions, filesOf, useApp } from '../store';
import { buildToolPresentation, ToolChips, ToolDetailBlocks, toolChips } from './ToolDetails';
import { toolAction, toolStatus, toolSummary, useDisclosure } from './ChatModel';
import { DisclosureCollapseRail } from './ChatTranscriptParts';

export const TOOL_ACTION_KEYS = { read: 'chat.toolRead', list: 'chat.toolListed', search: 'chat.toolSearched', write: 'chat.toolWrote', edit: 'chat.toolEdited', run: 'chat.toolRan', fetch: 'chat.toolFetched', fork: 'chat.toolUsed', delegate: 'chat.toolDelegated', todo: 'chat.todo.updated', use: 'chat.toolUsed' };
export const TOOL_RUNNING_KEYS = { read: 'chat.toolReading', list: 'chat.toolListing', search: 'chat.toolSearching', write: 'chat.toolWriting', edit: 'chat.toolEditing', run: 'chat.toolRunning', fetch: 'chat.toolFetching', fork: 'chat.toolUsing', delegate: 'chat.toolDelegating', todo: 'chat.todo.updating', use: 'chat.toolUsing' };
const PREVIEWABLE = new Set(['read', 'write', 'edit']);

export function ToolActionIcon({ action }) {
  const props = { size: 15, 'aria-hidden': true };
  switch (action) {
    case 'read': return <IconFileText {...props} />;
    case 'list': return <IconFolder {...props} />;
    case 'search': return <IconSearch {...props} />;
    case 'write': case 'edit': return <IconPencil {...props} />;
    case 'todo': return <IconListChecks {...props} />;
    case 'run': return <IconTerminal {...props} />;
    case 'fetch': return <IconGlobe {...props} />;
    case 'fork': return <IconBranch {...props} />;
    case 'delegate': return <IconBot {...props} />;
    default: return <IconWrench {...props} />;
  }
}

export function ToolRow({ part, active }) {
  const { t } = useTranslation();
  const detailsId = useId();
  const { call, result } = part;
  const status = toolStatus(part, active);
  const action = toolAction(call.name);
  const blocks = buildToolPresentation(call, result);
  const hasDetails = blocks.length > 0;
  const disclosure = useDisclosure(false);
  const open = disclosure.open && hasDetails;
  const summary = toolSummary(call, t);
  const path = PREVIEWABLE.has(action) ? String(call.input?.path || '') : '';
  const linked = useApp(s => Boolean(path) && Object.prototype.hasOwnProperty.call(filesOf(s), path));
  const chips = toolChips(call, result);
  const statusLabel = status === 'running' ? t('chat.running') : status === 'error' ? t('chat.toolFailed') : status === 'denied' ? t('chat.toolDenied') : t('chat.toolCompleted');
  const actionLabel = t(status === 'running' ? TOOL_RUNNING_KEYS[action] : TOOL_ACTION_KEYS[action]);
  return (
    <div className={`tool-row ${open ? 'open' : ''} status-${status}`} role="region" data-message-id={part.id} aria-label={`${t('chat.toolCall')}: ${call.name}, ${statusLabel}`}>
      <div className="tool-row-head">
        <button className="tool-row-header" aria-expanded={open} aria-controls={hasDetails ? detailsId : undefined} disabled={!hasDetails} title={summary || call.name} onClick={() => hasDetails && disclosure.toggle()}>
          <span className="tool-row-icon"><ToolActionIcon action={action} /></span>
          <span className={`tool-row-name ${status === 'running' ? 'running' : ''}`}>{actionLabel}</span>
          {summary ? (
            <span className={`tool-row-summary${linked ? ' linked' : ''}`} title={linked ? t('chat.previewFile') : undefined} onClick={linked ? e => { e.stopPropagation(); actions.setOpenFile(path); } : undefined}>{summary}</span>
          ) : null}
          <ToolChips chips={chips} />
          {status === 'running' ? <span className="tool-spinner" aria-label={t('chat.running')} />
            : status === 'error' ? <span className="tool-row-status error" aria-label={t('chat.toolFailed')}><IconCircleAlert size={13} />{t('chat.toolFailed')}</span>
            : status === 'denied' ? <span className="tool-row-status">{t('chat.toolDenied')}</span> : null}
          <span className="sr-only" role="status" aria-live="polite">{statusLabel}</span>
          {hasDetails ? <span className="tool-row-caret" aria-hidden><IconChevronRight size={12} /></span> : null}
        </button>
      </div>
      {open ? (
        <div className="tool-row-body" id={detailsId}>
          <DisclosureCollapseRail label={t('chat.collapseToolOutput')} onCollapse={disclosure.collapse} />
          <ToolDetailBlocks blocks={blocks} />
        </div>
      ) : null}
    </div>
  );
}
