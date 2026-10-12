// Small shared pieces of the transcript (PI-Desktop's features/chat/transcript/shared.tsx and ActivityGroup indicators).
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconCheck, IconCopy } from './icons';
import { TooltipButton } from './ui';
import { useCopy } from './ChatMarkdown';
import { formatDuration } from './ChatModel';

export function CopyButton({ text, label }) {
  const { copied, copy } = useCopy();
  const { t } = useTranslation();
  const tip = copied ? t('chat.copied') : label;
  return (
    <TooltipButton className={`copy-btn icon ${copied ? 'copied' : ''}`} tooltip={tip} ariaLabel={label} onClick={() => copy(text)}>
      {copied ? <IconCheck size={13} /> : <IconCopy size={13} />}
    </TooltipButton>
  );
}

export function DisclosureCollapseRail({ label, onCollapse }) {
  return <TooltipButton type="button" className="disclosure-collapse-rail" ariaLabel={label} tooltip={label} onClick={onCollapse} />;
}

/** Whole seconds since `since` (or since mount), ticking while `active`. */
export function useElapsed(active, since) {
  const startRef = useRef(since ?? Date.now());
  if (since !== undefined) startRef.current = since;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return Math.max(0, Math.floor(((active ? now : Date.now()) - startRef.current) / 1000));
}

const Dots = () => <span className="working-indicator-mark" aria-hidden="true"><span /><span /><span /></span>;

/** Keeps the running turn visible when nothing more specific is known. */
export function WorkingIndicator({ startedAt }) {
  const { t } = useTranslation();
  const elapsed = useElapsed(true, startedAt);
  return (
    <div className="working-indicator" data-testid="working-indicator" role="status" aria-live="polite">
      <Dots />
      <span className="working-indicator-label">{t('chat.running')}</span>
      {elapsed > 0 ? <span className="working-elapsed" aria-hidden="true">{formatDuration(elapsed)}</span> : null}
    </div>
  );
}

export function PlanningIndicator() {
  const { t } = useTranslation();
  return (
    <div className="planning-state-indicator" role="status" aria-live="polite" data-kind="plan" data-testid="planning-indicator">
      <Dots />
      <span>{t('plan.planning')}</span>
    </div>
  );
}
