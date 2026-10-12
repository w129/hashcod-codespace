// Settings shell: DOM of PI-Desktop's features/settings/SettingsPage.tsx, reduced to the destinations this platform has.
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp, actions } from '../store';
import { IconChevronLeft, IconInfo, IconSearch, IconSliders, IconSparkles } from '../components/icons';
import { cx } from '../components/ui';
import { ModelConfigPage } from './ModelConfigPage';
import { GeneralPage } from './GeneralPage';
import { AboutPage } from './AboutPage';

const NAV = [
  { id: 'general', group: 'settings.groupPreferences', labelKey: 'settings.nav.general', titleKey: 'settings.general', icon: <IconSliders size={14} />, Page: GeneralPage },
  { id: 'models', group: 'settings.groupAgent', labelKey: 'settings.nav.models', titleKey: 'settings.configuration', icon: <IconSparkles size={14} />, Page: ModelConfigPage },
  { id: 'about', group: 'settings.groupSystem', labelKey: 'settings.nav.info', titleKey: 'settings.about', icon: <IconInfo size={14} />, Page: AboutPage },
];

export function SettingsPage() {
  const { t } = useTranslation();
  const tab = useApp(s => s.settingsTab);
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const items = NAV.filter(item => !q || t(item.labelKey).toLowerCase().includes(q));
  const active = NAV.find(item => item.id === tab) || NAV[1];
  const Page = active.Page;
  const groups = [...new Set(items.map(item => item.group))];
  return (
    <div className="settings-shell settings-shell-full">
      <div className="settings-titlebar" aria-hidden="true" />
      <aside className="settings-nav sidebar-surface" aria-label={t('settings.title')}>
        <div className="settings-nav-top drag">
          <div className="settings-search-wrap no-drag">
            <IconSearch size={14} />
            <input className="settings-search" value={query} onChange={e => setQuery(e.target.value)} placeholder={t('settings.searchPlaceholder')} aria-label={t('settings.search')} spellCheck={false} autoCorrect="off" autoCapitalize="off" />
          </div>
        </div>
        <div className="settings-nav-scroll no-drag">
          {groups.length === 0 ? <div className="settings-nav-empty">{t('settings.noResults')}</div> : groups.map(group => (
            <div key={group} className="settings-nav-group">
              <div className="settings-nav-group-label">{t(group)}</div>
              {items.filter(item => item.group === group).map(item => (
                <button key={item.id} className={cx('settings-nav-item', active.id === item.id && 'active')} onClick={() => actions.setSettingsTab(item.id)}>
                  <span className="settings-nav-icon">{item.icon}</span>
                  <span className="settings-nav-label">{t(item.labelKey)}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
        <div className="settings-nav-footer no-drag">
          <button type="button" className="settings-back no-drag" data-nav="back-to-app" onClick={() => actions.setPage('chat')}>
            <IconChevronLeft size={15} />
            <span>{t('settings.backToApp')}</span>
          </button>
        </div>
      </aside>
      <div className="settings-content">
        <div className="settings-content-inner">
          <div className="settings-content-enter">
            <h1 className="settings-section-title"><span>{t(active.titleKey)}</span></h1>
            <Page />
          </div>
        </div>
      </div>
    </div>
  );
}
