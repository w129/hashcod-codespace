// SettingsRow / SettingsCard: DOM of PI-Desktop's features/settings/primitives.tsx.
import React from 'react';
import { HelpIcon } from '../components/ui';

export function SettingsRow({ title, description, detail, children }: { title?: any; description?: any; detail?: any; children?: any }) {
  return (
    <div className="settings-row">
      <div className="settings-row-copy">
        <div className="settings-row-title">{title}{description ? <HelpIcon label={description} /> : null}</div>
        {detail ? <div className="settings-row-detail">{detail}</div> : null}
      </div>
      <div className="settings-row-control">{children}</div>
    </div>
  );
}

export function SettingsCard({ title, description, children }: { title?: any; description?: any; children?: any }) {
  return (
    <section className="settings-card-block">
      {title ? (
        <div className="settings-card-heading-help">
          <div className="settings-card-heading-help"><h3 className="settings-card-heading">{title}</h3>{description ? <HelpIcon label={description} /> : null}</div>
        </div>
      ) : null}
      <div className="settings-panel">{children}</div>
    </section>
  );
}

/** Copy for text PI-Desktop's catalog has no key for (the platform's own facts): Spanish or English, never mixed. */
export const pick = (i18n, es, en) => ((i18n.resolvedLanguage || i18n.language || 'es').startsWith('en') ? en : es);
