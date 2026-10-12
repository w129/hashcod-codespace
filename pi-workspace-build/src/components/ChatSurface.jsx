// The chat page surface (PI-Desktop's ChatSurface.tsx): the home empty state (mascot hero + composer) while the session has no transcript,
// otherwise the session pane with the docked composer; plus the error / notice layer. Onboarding checklist and width handles are not ported.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { actions, activeProject, activeSession, useApp } from '../store';
import { HomeMascotLogo } from './HomeMascotLogo';
import { HomeProjectSwitcher } from './ChatHomeProjectSwitcher';
import { IconX } from './icons';
import { TooltipButton } from './ui';
import { SessionPane } from './ChatSessionPane';
import { Composer } from './Composer';

const SETTINGS_CODES = new Set(['MODEL_NOT_CONFIGURED', 'no_key', 'key_rejected']);

function ChatNotices() {
  const { t, i18n } = useTranslation();
  const error = useApp(s => s.error), notice = useApp(s => s.notice), running = useApp(s => s.running);
  const text = error ? (i18n.exists(`errors.${error.code}`) ? t(`errors.${error.code}`) : error.message) : notice;
  if (!text) return null;
  const configError = error && SETTINGS_CODES.has(error.code);
  return (
    <div className="chat-error-layer">
      <div className="chat-error-notice">
        <span title={error?.message || text}>{text}</span>
        {configError ? <button type="button" className="chat-error-action" onClick={() => actions.setSettingsTab('models')}>{t('errors.action.openSettings')}</button> : null}
        {error && !configError && !running ? <button type="button" className="chat-error-action" onClick={() => actions.retryLast()}>{t('errors.action.retry')}</button> : null}
        <TooltipButton type="button" tooltip={t('errors.action.dismiss')} ariaLabel={t('errors.action.dismiss')} className="chat-error-dismiss" onClick={() => (error ? actions.dismissError() : actions.setNotice(''))}>
          <IconX size={13} />
        </TooltipButton>
      </div>
    </div>
  );
}

export function ChatSurface() {
  const { t } = useTranslation();
  const session = useApp(s => activeSession(s)), project = useApp(s => activeProject(s));
  const hasLive = useApp(s => s.live.length > 0), permissionPending = useApp(s => Boolean(s.pendingPermission));
  const hasTranscript = Boolean(session?.messages?.length) || hasLive || permissionPending;
  const heroProject = session?.projectId ? project?.name || null : null;
  const temporary = Boolean(session && !session.projectId);
  const marker = '__PROJECT__';
  const [before = '', after = ''] = t('chat.emptyTitleInProject', { project: marker }).split(marker);
  return (
    <div className="chat-surface route-surface">
      {!hasTranscript ? (
        <div className="home-main-content" data-testid="home-empty" data-home-session-kind={heroProject ? 'project' : temporary ? 'temporary' : 'empty'}>
          <div className="home-scroll">
            <div className="home-stack-inner">
              <div className="empty-hero">
                <div className="empty-hero-icon" data-testid="home-icon" aria-hidden><HomeMascotLogo /></div>
                <h1>
                  {heroProject ? <>{before}<HomeProjectSwitcher name={heroProject} />{after}</> : temporary ? t('chat.emptyTitleTemporary') : t('chat.emptyTitle')}
                </h1>
              </div>
            </div>
          </div>
          <div className="home-composer-wrap"><Composer variant="home" /></div>
        </div>
      ) : (
        <>
          <div className="session-panes">{session ? <SessionPane key={session.id} sessionId={session.id} /> : null}</div>
          <Composer variant="docked" />
        </>
      )}
      <ChatNotices />
    </div>
  );
}
