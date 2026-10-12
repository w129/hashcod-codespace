// About tab: application, license and source notices.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { SettingsCard, SettingsRow, pick } from './primitives';

export function AboutPage() {
  const { t, i18n } = useTranslation();
  const txt = (es, en) => pick(i18n, es, en);
  return (
    <div className="settings-stack">
      <SettingsCard>
        <SettingsRow title={t('settings.application')}>
          <div className="settings-about-meta"><div className="font-medium">PI-Desktop</div></div>
        </SettingsRow>
        <SettingsRow title={txt('Licencia', 'License')}
          detail={txt('Interfaz derivada de PI-Desktop, distribuida bajo la GNU LGPL v3.0. Se incluye el texto de la licencia original.', 'Interface derived from PI-Desktop, distributed under the GNU LGPL v3.0. The original license text is included.')}>
          <a className="btn btn-secondary" href="/apps/pi/LICENSE" target="_blank" rel="noopener">LGPL-3.0</a>
        </SettingsRow>
        <SettingsRow title={txt('Código fuente', 'Source code')}
          detail={txt('Código fuente completo de esta interfaz, conforme a la LGPL.', 'Complete source code of this interface, as the LGPL requires.')}>
          <a className="btn btn-secondary" href="/apps/pi/source.tar.gz" rel="noopener">source.tar.gz</a>
        </SettingsRow>
        <SettingsRow title={txt('Proyecto original', 'Upstream project')} detail="github.com/vastsa/pi-desktop">
          <a className="btn btn-secondary" href="https://github.com/vastsa/pi-desktop" target="_blank" rel="noopener noreferrer">GitHub</a>
        </SettingsRow>
      </SettingsCard>
    </div>
  );
}
