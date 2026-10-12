// General tab: Appearance card with the language row (theme is fixed dark on this platform, so no theme row).
import React from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';
import { SettingsCard, SettingsRow } from './primitives';
import { SettingsMenuSelect } from './SettingsMenuSelect';

const LANGUAGES = [{ id: 'en', label: 'English' }, { id: 'es', label: 'Español' }];

export function GeneralPage() {
  const { t } = useTranslation();
  const current = (i18n.resolvedLanguage || i18n.language || 'es').startsWith('en') ? 'en' : 'es';
  const change = id => { void i18n.changeLanguage(id); document.documentElement.lang = id; };
  return (
    <div className="settings-stack">
      <SettingsCard title={t('settings.appearance')}>
        <SettingsRow title={t('settings.language')}>
          <SettingsMenuSelect label={t('settings.language')} value={current} onChange={change} options={LANGUAGES} />
        </SettingsRow>
      </SettingsCard>
    </div>
  );
}
