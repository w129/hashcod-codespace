// Plan approval (PI-Desktop's PlanApprovalBar.tsx): shown when plan mode finished. Reject keeps planning (dismissPlanApproval);
// Approve switches to agent mode and runs the plan (approvePlan) with the chosen permission mode (Ask / Auto).
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { actions, activeSession, useApp } from '../store';
import { IconCheck, IconChevronDown } from './icons';
import { TooltipButton } from './ui';
import { AnchoredMenu } from './ComposerMenu';

const MODES = ['ask', 'auto'];
const MODE_LABELS = { ask: 'ask', auto: 'auto' };
const APPROVE_LABELS = { ask: 'approveAsk', auto: 'approveAuto' };

export function PlanApprovalBar() {
  const { t } = useTranslation();
  const title = useApp(s => activeSession(s)?.title), permission = useApp(s => s.permission);
  const [menuOpen, setMenuOpen] = useState(false);
  const [resolving, setResolving] = useState(false);
  const copy = name => t(`plan.${name}`);
  const approve = mode => { if (resolving) return; setMenuOpen(false); setResolving(true); actions.setPermission(mode); void actions.approvePlan(); };
  const reject = () => { if (!resolving) actions.dismissPlanApproval(); };
  return (
    <section className="plan-approval-bar" role="region" aria-label={copy('approvalRegion')} aria-busy={resolving} data-kind="plan" data-status="pending" data-testid="plan-approval-bar">
      <span className="sr-only" role="status" aria-live="polite">{copy('readyAnnouncement')}</span>
      <div className="plan-approval-copy">
        <h2 className="plan-approval-title">{title?.trim() || copy('untitled')}</h2>
        <div className="plan-approval-details" />
      </div>
      <div className="plan-approval-actions">
        <button type="button" className="plan-approval-reject" disabled={resolving} onClick={reject}>{copy('reject')}</button>
        <AnchoredMenu className="plan-approval-split" open={menuOpen} onClose={() => setMenuOpen(false)} menuClassName="plan-approval-menu" label={copy('chooseApprovalMode')} role="menu" align="end" side="top"
          trigger={ref => (
            <>
              <button type="button" className="plan-approval-approve-main" disabled={resolving} aria-label={copy(APPROVE_LABELS[permission])} onClick={() => approve(permission)}>
                {resolving ? copy('approving') : copy(APPROVE_LABELS[permission])}
              </button>
              <TooltipButton ref={ref} type="button" className="plan-approval-approve-menu" disabled={resolving} ariaLabel={copy('chooseApprovalMode')} tooltip={copy('chooseApprovalMode')} aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(o => !o)}>
                <IconChevronDown size={13} aria-hidden />
              </TooltipButton>
            </>
          )}>
          {MODES.map(candidate => (
            <button key={candidate} type="button" className="plan-approval-menu-item" role="menuitemradio" aria-checked={permission === candidate} disabled={resolving} onClick={() => approve(candidate)}>
              <span>{copy(MODE_LABELS[candidate])}</span>
              {permission === candidate ? <IconCheck size={13} aria-hidden /> : null}
            </button>
          ))}
        </AnchoredMenu>
      </div>
    </section>
  );
}
