// Inline permission request (PI-Desktop's PermissionCard.tsx): shown while «Preguntar» mode waits for the user to allow a file change.
// "Allow for this chat" and subagent attribution have no equivalent in this engine and are not shown.
import React, { useMemo, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { actions, activeProject, useApp } from '../store';
import { Button } from './ui';
import { buildToolPresentation, ToolDetailBlocks } from './ToolDetails';

const RISK = { write_file: 'medium', edit_file: 'medium', delete_file: 'high' };

export function PermissionCard({ call }) {
  const { t } = useTranslation();
  const [resolving, setResolving] = useState(false);
  const workspace = useApp(s => activeProject(s)?.name);
  const risk = RISK[call.name] || 'high';
  const argBlocks = useMemo(() => buildToolPresentation(call, null), [call]);
  const resolve = allow => {
    if (resolving) return;
    setResolving(true);
    actions.resolvePermission(allow);
    window.requestAnimationFrame(() => document.querySelector<HTMLElement>('.composer-input')?.focus());
  };
  return (
    <section className={`permission-card risk-${risk}`} role="region" aria-label={t('permission.title')}>
      <div className="permission-card-header">
        <span className="permission-card-title" role="status" aria-live="polite">{t('permission.title')}</span>
        <span className={`permission-risk risk-${risk}`}>{t(`permission.risk.${risk}`)}</span>
      </div>
      <div className="permission-card-prompt">
        <Trans i18nKey="permission.allowPrompt" values={{ tool: call.name }} components={{ highlight: <span className="text-text-primary" /> }} />
      </div>
      {call.input?.path ? <div className="permission-card-reason">{String(call.input.path)}</div> : null}
      {argBlocks.length > 0 ? <div className="permission-card-args"><ToolDetailBlocks blocks={argBlocks} /></div> : null}
      <div className="permission-card-meta">
        <span title={workspace}>{t('permission.workspace', { workspace: workspace || t('permission.temporarySession') })}</span>
      </div>
      <div className="permission-card-actions">
        <Button variant="ghost" disabled={resolving} onClick={() => resolve(false)}>{t('permission.deny')}</Button>
        <Button variant="primary" disabled={resolving} onClick={() => resolve(true)}>{t('permission.allowOnce')}</Button>
      </div>
    </section>
  );
}
