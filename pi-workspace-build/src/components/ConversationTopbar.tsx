// Port of PI-Desktop's ConversationTopbar.tsx (same DOM/classes), driven by the store.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { useApp, actions } from '../store';
import { IconSidebar, IconNewSession, IconSearch } from './icons';
import { TooltipButton } from './ui';

function isDefaultSessionTitle(title) {
  const trimmed = (title || '').trim().toLowerCase();
  return !trimmed || ['sesión nueva', 'new task', 'new chat'].includes(trimmed);
}

export function ConversationTopbar() {
  const { t } = useTranslation();
  const sidebarCollapsed = useApp(s => s.sidebarCollapsed), workPanelOpen = useApp(s => s.workPanelOpen);
  const activeProjectId = useApp(s => s.activeProjectId);
  const activeSession = useApp(s => s.sessions.find(x => x.id === s.activeSessionId));
  const projectLabel = useApp(s => s.projects.find(p => p.id === (s.sessions.find(x => x.id === s.activeSessionId)?.projectId))?.name || null);
  const shortcut = (mod, key) => `${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : `${mod}+`}${key}`;
  const withShortcut = (label, key) => t('nav.actionWithShortcut', { action: label, shortcut: shortcut('Ctrl', key) });
  const fullTaskTitle = isDefaultSessionTitle(activeSession?.title) ? t('chat.untitledTask') : activeSession.title;
  return (
    <div className={`conversation-topbar${sidebarCollapsed ? ' ct-collapsed' : ''}${workPanelOpen ? ' ct-work-panel-open' : ''}`} role="toolbar" aria-label={t('nav.conversation')}>
      <div className="ct-left">
        <div className="ct-lead" aria-hidden={!sidebarCollapsed}>
          <TooltipButton type="button" className="ct-icon-btn" tooltip={t('nav.toggleSidebar')} ariaLabel={t('nav.toggleSidebar')} tabIndex={sidebarCollapsed ? undefined : -1} onClick={actions.toggleSidebar}>
            <IconSidebar size={15} />
          </TooltipButton>
        </div>
        <div className="ct-title-wrap" title={projectLabel ? `${projectLabel} · ${fullTaskTitle}` : fullTaskTitle}>
          <span className="ct-title">{fullTaskTitle}</span>
        </div>
      </div>
      <div className="ct-right">
        <div className="ct-actions">
          <TooltipButton type="button" className="ct-icon-btn" tooltip={t('nav.newTask')} ariaLabel={t('nav.newTask')} onClick={() => { actions.createSession({ projectId: activeSession?.projectId ?? activeProjectId }).then(() => requestAnimationFrame(() => document.querySelector<HTMLElement>('.composer-input')?.focus())); }}>
            <IconNewSession size={15} />
          </TooltipButton>
          <TooltipButton type="button" className="ct-icon-btn" tooltip={withShortcut(t('nav.search'), 'K')} ariaLabel={t('nav.search')} onClick={() => actions.setSearchOpen(true)}>
            <IconSearch size={15} />
          </TooltipButton>
        </div>
      </div>
    </div>
  );
}
