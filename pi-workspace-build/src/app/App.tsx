// App shell: the DOM and class names of PI-Desktop's renderer (features/app/AppShell.tsx), driven by this platform's store.
import React, { useEffect } from 'react';
import { useApp, actions } from '../store';
import { PortalVisibilityProvider } from '../lib/portal-visibility';
import { Sidebar } from '../components/Sidebar';
import { ConversationTopbar } from '../components/ConversationTopbar';
import { ChatSurface } from '../components/ChatSurface';
import { WorkPanel } from '../components/WorkPanel';
import { SettingsPage } from '../settings/SettingsPage';
import { SearchDialog } from '../components/SearchDialog';
import { ToastHost } from '../components/Toast';
import { TooltipButton } from '../components/ui';
import { IconPanel, IconPanelOpen } from '../components/icons';
import { useTranslation } from 'react-i18next';

const cx = (...parts) => parts.filter(Boolean).join(' ');

export default function App() {
  const { t } = useTranslation();
  const ready = useApp(s => s.ready), page = useApp(s => s.page), collapsed = useApp(s => s.sidebarCollapsed), panelOpen = useApp(s => s.workPanelOpen);
  const searchOpen = useApp(s => s.searchOpen), activeSessionId = useApp(s => s.activeSessionId);
  useEffect(() => {
    const onKey = event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); actions.setSearchOpen(true); }
      else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'b') { event.preventDefault(); actions.toggleSidebar(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const toggleLabel = panelOpen ? t('workPanel.hide', { defaultValue: 'Hide work panel' }) : t('workPanel.show', { defaultValue: 'Show work panel' });
  return (
    <div className={cx('app-shell', !ready && 'app-shell-boot', page === 'settings' && ready && 'settings-mode', collapsed && 'sidebar-collapsed')} style={{ '--ds-sidebar-width': '288px' } as React.CSSProperties}>
      <div className="app-scenic-backdrop" aria-hidden />
      {ready ? <>
        <PortalVisibilityProvider visible={page !== 'settings'}>
          <div className="app-chat-shell" hidden={page === 'settings'} inert={page === 'settings' ? true : undefined}>
            {!collapsed ? <Sidebar /> : null}
            <section className="main-pane">
              <ConversationTopbar />
              <ChatSurface />
            </section>
            {panelOpen ? <WorkPanel /> : null}
            <TooltipButton type="button" className="app-work-panel-toggle no-drag" tooltip={toggleLabel} ariaLabel={toggleLabel} aria-pressed={panelOpen} disabled={!activeSessionId} onClick={actions.toggleWorkPanel}>
              <span className="app-work-panel-toggle-icon" aria-hidden><IconPanel size={15} /><IconPanelOpen size={15} /></span>
            </TooltipButton>
          </div>
        </PortalVisibilityProvider>
        {page === 'settings' ? <SettingsPage /> : null}
        <SearchDialog open={searchOpen} onClose={() => actions.setSearchOpen(false)} />
        <ToastHost />
      </> : null}
    </div>
  );
}
