// One assistant turn (PI-Desktop's AssistantTurn / TurnProcess / ProcessActivityGroup / AssistantTurnParts): a collapsible "process" section
// holding the intermediate text and tool-activity groups, then the final answer with its copy action.
import React, { memo, useId } from 'react';
import { useTranslation } from 'react-i18next';
import { IconChevronRight, IconCircleAlert, IconSparkles } from './icons';
import { Markdown } from './ChatMarkdown';
import { ToolRow } from './ToolRow';
import { CopyButton, DisclosureCollapseRail, useElapsed } from './ChatTranscriptParts';
import { blocksOf, formatDuration, projectTurn, toolAction, useDisclosure } from './ChatModel';

const isIssue = part => Boolean(part.result?.isError);

function summarize(items) {
  const tools = items.length, issues = items.filter(isIssue).length;
  const allSearch = items.every(i => toolAction(i.call.name) === 'search');
  return { tools, issues, label: allSearch ? 'chat.activitySearches' : 'chat.activityTools' };
}

function TextBubble({ part, streaming }) {
  return (
    <div className={`message-bubble assistant-turn-fragment${streaming ? ' streaming' : ''}`} data-message-id={part.id}>
      {part.text ? <div className="prose-chat"><Markdown source={part.text} /></div> : null}
    </div>
  );
}

function ActivityGroup({ items, active }) {
  const { t } = useTranslation();
  const detailsId = useId();
  const grouped = items.length > 1;
  const disclosure = useDisclosure(!grouped || active);
  const open = !grouped || disclosure.open;
  const summary = summarize(items);
  return (
    <div className={`process-activity-group${grouped ? ' grouped' : ' singleton'}${open ? ' open' : ''}`}>
      {grouped ? (
        <button type="button" className="tool-activity-header" aria-expanded={open} aria-controls={detailsId} onClick={disclosure.toggle}>
          <span className="tool-activity-icon" aria-hidden><IconSparkles size={14} /></span>
          <span className={`tool-activity-label${active ? ' running' : ''}`}>{t(summary.label, { count: summary.tools })}</span>
          {active ? <span className="tool-activity-count">{t('chat.running')}</span> : null}
          {summary.issues > 0 ? <span className="turn-process-error"><IconCircleAlert size={14} aria-hidden />{t('chat.activityFailures', { count: summary.issues })}</span> : null}
          <span className="tool-activity-caret" aria-hidden><IconChevronRight size={12} /></span>
        </button>
      ) : null}
      <div id={detailsId} className="process-activity-body" hidden={!open} inert={!open}>
        {grouped ? <DisclosureCollapseRail label={t('chat.collapseActivityGroup')} onCollapse={disclosure.collapse} /> : null}
        {items.map(part => <ToolRow key={part.id} part={part} active={active && !part.result} />)}
      </div>
    </div>
  );
}

function TurnParts({ parts, isActive }) {
  const blocks = blocksOf(parts);
  return blocks.map((block, index) => {
    const last = index === blocks.length - 1;
    return block.kind === 'activity'
      ? <ActivityGroup key={`g-${block.items[0].id}`} items={block.items} active={isActive && last} />
      : <TextBubble key={block.part.id} part={block.part} streaming={isActive && last} />;
  });
}

function TurnProcess({ turn, process, isActive }) {
  const { t } = useTranslation();
  const detailsId = useId();
  const tools = process.filter(p => p.kind === 'tool');
  const issues = tools.filter(isIssue).length;
  const disclosure = useDisclosure(isActive);
  const elapsed = useElapsed(isActive, turn.startedAt);
  const settled = turn.endedAt && turn.startedAt ? Math.round((turn.endedAt - turn.startedAt) / 1000) : tools.reduce((sum, p) => sum + (p.result?.ms || 0), 0) / 1000;
  if (!process.some(p => (p.kind === 'tool') || p.text.trim())) return null;
  const open = disclosure.open;
  return (
    <section className={`turn-process${open ? ' open' : ''}${isActive ? ' active' : ''}`}>
      <button type="button" className="tool-activity-header" aria-expanded={open} aria-controls={detailsId} onClick={disclosure.toggle}>
        <span className="tool-activity-icon" aria-hidden><IconSparkles size={14} /></span>
        <span className={`tool-activity-label${isActive ? ' running' : ''}`}>{t(isActive ? 'chat.processingFor' : 'chat.processedFor', { time: formatDuration(isActive ? elapsed : settled) })}</span>
        {issues > 0 ? <span className="turn-process-error"><IconCircleAlert size={14} aria-hidden />{t('chat.activityFailures', { count: issues })}</span> : null}
        {tools.length > 0 ? <span className="tool-activity-count">{t('chat.processTools', { count: tools.length })}</span> : null}
        <span className="tool-activity-caret" aria-hidden><IconChevronRight size={12} /></span>
      </button>
      <div id={detailsId} className="turn-process-body" hidden={!open} inert={!open}>
        <DisclosureCollapseRail label={t('chat.collapseProcess')} onCollapse={disclosure.collapse} />
        <TurnParts parts={process} isActive={isActive} />
      </div>
    </section>
  );
}

export const AssistantTurn = memo(function AssistantTurn({ turn, isActive }: { turn: any; isActive?: boolean }) {
  const { t } = useTranslation();
  const { process, responses } = projectTurn(turn);
  const answer = responses.map(r => r.text).join('\n\n');
  const complete = !isActive && Boolean(answer.trim());
  return (
    <div className={`message-row assistant assistant-turn${isActive && responses.length ? ' streaming' : ''}`} data-minimap-id={turn.id} data-row-role="assistant" role="article" aria-label={t('chat.assistantMessage')}>
      <div className="message-col">
        <TurnProcess turn={turn} process={process} isActive={isActive} />
        <TurnParts parts={responses} isActive={isActive} />
        {complete ? <div className="message-actions"><CopyButton text={answer} label={t('chat.copy')} /></div> : null}
      </div>
    </div>
  );
});
