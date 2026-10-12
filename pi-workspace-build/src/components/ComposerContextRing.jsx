// Context ring (PI-Desktop's ContextUsageInspector.tsx): the last request's input tokens against the model's window, with a click-open
// popover. Tool-token, cache, timing and compaction rows have no data source here and are not shown.
import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { contextWindowOf, useApp } from '../store';
import { TooltipButton } from './ui';
import { formatTokens } from './ChatModel';

const R = 9, C = 2 * Math.PI * R;

export function ComposerContextRing() {
  const { t } = useTranslation();
  const panelId = useId();
  const session = useApp(s => s.sessions.find(x => x.id === s.activeSessionId));
  const model = useApp(s => s.key.model);
  const triggerRef = useRef(null), popoverRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const used = session?.lastInput || 0, window_ = contextWindowOf(model);
  useEffect(() => {
    if (!open) { setPos(null); return undefined; }
    const place = () => {
      const trig = triggerRef.current?.getBoundingClientRect(), pop = popoverRef.current; if (!trig || !pop) return;
      const w = pop.offsetWidth, h = pop.offsetHeight;
      setPos({ left: Math.max(8, Math.min(trig.left + trig.width / 2 - w / 2, innerWidth - w - 8)), top: Math.max(8, trig.top - h - 8), maxWidth: innerWidth - 16 });
    };
    const frame = requestAnimationFrame(place);
    const down = e => { if (!triggerRef.current?.contains(e.target) && !popoverRef.current?.contains(e.target)) setOpen(false); };
    const key = e => { if (e.key === 'Escape') { setOpen(false); triggerRef.current?.focus(); } };
    window.addEventListener('pointerdown', down, true); window.addEventListener('keydown', key); window.addEventListener('resize', place);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key); window.removeEventListener('resize', place); };
  }, [open]);
  if (!used) return null;
  const usedRatio = Math.min(1, used / window_), usedPercent = Math.round(usedRatio * 100), remaining = Math.max(0, window_ - used), remainingPercent = 100 - usedPercent;
  const level = remainingPercent <= 10 ? 'critical' : remainingPercent <= 25 ? 'warning' : 'comfortable';
  const aria = t('chat.usageContextAria', { state: t('chat.usageContextAriaRemaining'), percent: remainingPercent, count: formatTokens(remaining) });
  const usage = session.usage || { input: 0, output: 0 };
  return (
    <div className="context-inspector" data-level={level} data-open={open ? 'true' : 'false'}>
      <TooltipButton ref={triggerRef} type="button" className="context-inspector-trigger" tooltip={aria} ariaLabel={aria} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => setOpen(o => !o)}>
        <svg className="context-inspector-ring" viewBox="0 0 24 24" aria-hidden="true">
          <circle className="context-inspector-ring-track" cx="12" cy="12" r={R} />
          <circle className="context-inspector-ring-progress" cx="12" cy="12" r={R} strokeDasharray={C} strokeDashoffset={C * (1 - remainingPercent / 100)} />
        </svg>
        <span className="context-inspector-ring-value">{remainingPercent}%</span>
      </TooltipButton>
      {open ? createPortal(
        <div ref={popoverRef} className={`context-inspector-popover${pos ? ' is-open' : ''}`} id={panelId} role="dialog" aria-label={t('chat.usageContextLabel')} style={pos ? { top: pos.top, left: pos.left, maxWidth: pos.maxWidth } : undefined}>
          <div className="context-inspector-heading">
            <strong className="context-inspector-heading-value">{t('chat.usageContextLeft', { count: formatTokens(remaining) })}</strong>
            <strong className="context-inspector-heading-percent">{remainingPercent}%</strong>
          </div>
          <div className="context-inspector-window">
            <span>{t('chat.usageContextWindow')}</span>
            <strong>{t('chat.usageContextTokens', { used: formatTokens(used), window: formatTokens(window_) })}</strong>
            <span className="context-inspector-window-percent">{usedPercent}%</span>
          </div>
          <div className="context-inspector-summary">
            <div className="context-inspector-summary-row">
              <strong>{t('chat.usageProviderUsage')}</strong>
              <span className="context-inspector-summary-values">
                <span>{t('chat.usageInput')} {formatTokens(usage.input || 0)}</span>
                <span>{t('chat.usageOutput')} {formatTokens(usage.output || 0)}</span>
              </span>
            </div>
          </div>
        </div>, document.body) : null}
    </div>
  );
}
