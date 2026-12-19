// Models tab (DOM of components/settings/ModelConfigPage + ServiceRow): the platform's three providers and the sealed key.
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PROVIDERS, useApp, actions } from '../store';
import { Badge } from '../components/ui';
import { SettingsCard, SettingsRow } from './primitives';
import { SettingsMenuSelect } from './SettingsMenuSelect';
import { ServiceMonogram } from './ServiceMonogram';
import { ProviderSetupDialog } from './ProviderSetupDialog';

export function ModelConfigPage() {
  const { t } = useTranslation();
  const key = useApp(s => s.key);
  const [setupFor, setSetupFor] = useState(null);
  const ids = Object.keys(PROVIDERS);
  const active = key.configured ? PROVIDERS[key.provider] : null;
  const models = active ? (active.models.includes(key.model) ? active.models : [key.model, ...active.models]) : [];

  return (
    <div className="settings-stack model-config-page">
      <SettingsCard title={t('settings.defaultsTitle')}>
        <div className="settings-row model-default-row">
          <div className="settings-row-copy model-default-copy">
            <div className="settings-row-title model-default-label">{t('settings.defaultModel')}</div>
            <div className="settings-row-detail model-default-value">
              {active ? (<>
                <span className="model-default-provider">{active.label}</span>
                <span className="model-default-sep" aria-hidden>·</span>
                <span className="model-default-model font-mono">{key.model}</span>
              </>) : <span className="model-default-empty" role="status">{t('settings.defaultModelNone')}</span>}
            </div>
          </div>
          {active ? <SettingsMenuSelect label={t('settings.defaultModel')} value={key.model} onChange={actions.setModel} options={models.map(id => ({ id, label: id }))} /> : null}
        </div>
      </SettingsCard>

      <section className="settings-card-block">
        <div className="model-config-section-head">
          <div className="settings-card-heading-line">
            <h3 className="settings-card-heading">{t('settings.providers')}</h3>
            <span className="provider-section-count">{ids.length}</span>
          </div>
        </div>
        <div className="settings-panel model-provider-panel">
          <ul className="model-provider-list">
            {ids.map(id => {
              const meta = PROVIDERS[id], connected = key.configured && key.provider === id;
              return (
                <li key={id} className="model-provider-row is-openable" data-provider-id={id} tabIndex={0} aria-label={t('settings.serviceRowLabel', { name: meta.label })}
                  onClick={() => setSetupFor(id)} onKeyDown={event => { if (event.key === 'Enter' && event.target === event.currentTarget) { event.preventDefault(); setSetupFor(id); } }}>
                  <ServiceMonogram name={meta.label} />
                  <div className="model-provider-row-copy">
                    <div className="model-provider-row-title">
                      <span className="model-provider-row-name">{meta.label}</span>
                      {connected ? <Badge tone="success">{t('settings.vendorConnected')}</Badge> : <Badge tone="warning">{t('settings.noSecret')}</Badge>}
                    </div>
                    <div className="model-provider-row-meta">
                      <span>{connected ? key.model : meta.model}</span>
                      <span className="model-provider-meta-dot" aria-hidden>·</span>
                      <span>{t('settings.providerModelCount', { count: meta.models.length })}</span>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </section>
      {setupFor ? <ProviderSetupDialog key={setupFor} providerId={setupFor} onClose={() => setSetupFor(null)} /> : null}
    </div>
  );
}
