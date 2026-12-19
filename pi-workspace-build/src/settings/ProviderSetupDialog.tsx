// Add/edit AI provider dialog (DOM of ProviderSetupDialog + ProviderConnectionFields), bound to the sealed-key relay.
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PROVIDERS, actions, useApp } from '../store';
import { Button, Field, PasswordInput, portalOverlay } from '../components/ui';
import { SettingsMenuSelect } from './SettingsMenuSelect';
import { ServiceMonogram } from './ServiceMonogram';
import { pick } from './primitives';

export function ProviderSetupDialog({ providerId, onClose }) {
  const { t, i18n } = useTranslation();
  const key = useApp(s => s.key);
  const meta = PROVIDERS[providerId];
  const connected = key.configured && key.provider === providerId;
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(connected && key.model ? key.model : meta.model);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const models = meta.models.includes(model) ? meta.models : [model, ...meta.models];

  const save = async () => {
    setSaving(true); setError('');
    try { await actions.saveKey({ provider: providerId, model, apiKey }); onClose(); }
    catch (failure) { setError(failure?.message || String(failure)); }
    finally { setSaving(false); }
  };
  const forget = async () => { setSaving(true); try { await actions.forgetKey(); onClose(); } finally { setSaving(false); } };
  const canSave = !saving && apiKey.trim() !== '' && model.trim() !== '';

  return portalOverlay(
    <div className="overlay provider-setup-overlay" role="presentation" onClick={() => { if (!saving) onClose(); }}>
      <div className="dialog provider-setup-dialog" role="dialog" aria-modal="true" aria-labelledby="provider-setup-title" onClick={event => event.stopPropagation()}>
        <div className="provider-setup-head">
          <h3 id="provider-setup-title" className="provider-setup-title">{connected ? t('settings.editProvider') : t('settings.addProviderTitle')}</h3>
          <div className="provider-setup-head-actions">
            {connected ? <Button variant="ghost" size="sm" disabled={saving} onClick={() => void forget()}>{t('settings.delete')}</Button> : null}
            <Button variant="ghost" size="sm" disabled={saving} onClick={onClose}>{t('settings.cancel')}</Button>
            <Button variant="primary" size="sm" disabled={!canSave} onClick={() => void save()}>{t('settings.saveProvider')}</Button>
          </div>
        </div>
        <div className="provider-setup-body">
          <div className="provider-setup-credentials">
            <div className="provider-setup-fields is-named">
              <div className="provider-setup-field-row provider-setup-service-row is-named">
                <div className="block space-y-1.5">
                  <div className="text-sm text-text-secondary">{t('settings.service')}</div>
                  <div className="provider-service-chip">
                    <ServiceMonogram name={meta.label} />
                    <span className="provider-service-chip-copy"><span className="provider-service-chip-name">{meta.label}</span></span>
                  </div>
                </div>
                <div className="provider-setup-key">
                  <Field label={t('settings.apiKey')} hint={connected ? t('settings.apiKeyKeepHint') : undefined}>
                    <PasswordInput value={apiKey} placeholder={meta.hint} className="font-mono text-sm-plus" autoComplete="off" autoFocus
                      showLabel={t('settings.configSync.showPassword')} hideLabel={t('settings.configSync.hidePassword')}
                      onChange={event => setApiKey(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && canSave) void save(); }} />
                  </Field>
                </div>
              </div>
            </div>
          </div>
          <div className="settings-row model-default-row">
            <div className="settings-row-copy"><div className="settings-row-title">{t('settings.defaultModel')}</div></div>
            <SettingsMenuSelect label={t('settings.defaultModel')} value={model} onChange={setModel} options={models.map(id => ({ id, label: id }))} />
          </div>
          {error ? <div className="provider-setup-field-error" role="alert">{error}</div> : null}
          <div className="settings-row-detail">{t('settings.keySealedNote', { defaultValue: pick(i18n, 'La clave se valida y se guarda cifrada en el servidor (cookie HttpOnly) durante 30 minutos; el navegador no vuelve a verla.', 'The key is validated and kept encrypted on the server (HttpOnly cookie) for 30 minutes; the browser never sees it again.') })}</div>
        </div>
      </div>
    </div>
  );
}
