// Model chip + searchable model list (PI-Desktop's ComposerModelPicker / ComposerModelList). The list is the connected provider's models
// from PROVIDERS; picking one calls actions.setModel. Reasoning levels and per-model badges are not offered by this engine.
import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PROVIDERS, actions, contextWindowOf, useApp } from '../store';
import { IconBot, IconCheck, IconChevronDown, IconSearch } from './icons';
import { TooltipButton } from './ui';
import { AnchoredMenu } from './ComposerMenu';
import { formatTokens } from './ChatModel';

export function ComposerModelPicker({ onCloseOtherMenus, controlsBlocked }) {
  const { t } = useTranslation();
  const key = useApp(s => s.key);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const provider = PROVIDERS[key.provider] || PROVIDERS.anthropic;
  const models = useMemo(() => {
    const all = provider.models.includes(key.model) || !key.model ? provider.models : [key.model, ...provider.models];
    const needle = query.trim().toLowerCase();
    return needle ? all.filter(m => m.toLowerCase().includes(needle)) : all;
  }, [provider, key.model, query]);
  const label = key.model || t('chat.model');
  return (
    <AnchoredMenu className="composer-model-thinking" open={open} onClose={() => setOpen(false)} menuClassName="composer-model-menu composer-model-thinking-menu" label={t('chat.model')} role="menu" align="end" side="top" initialFocus="input"
      trigger={ref => (
        <TooltipButton ref={ref} type="button" className={`icon-btn composer-model-thinking-chip ${open ? 'active' : ''}`} tooltip={label} ariaLabel={`${t('chat.model')}: ${label}`} aria-haspopup="menu" aria-expanded={open} disabled={controlsBlocked}
          onClick={() => { onCloseOtherMenus(); if (!open) setQuery(''); setOpen(o => !o); }}>
          <span className="composer-model-thinking-icon" aria-hidden="true"><IconBot size={14} /></span>
          <span className="composer-model-thinking-model">{label}</span>
          <IconChevronDown size={12} aria-hidden="true" className="composer-model-thinking-chevron" />
        </TooltipButton>
      )}>
      <div className="composer-menu-root">
        <label className="composer-model-search">
          <IconSearch size={13} aria-hidden="true" />
          <span className="sr-only">{t('chat.searchModels')}</span>
          <input type="text" value={query} placeholder={t('chat.searchModels')} aria-label={t('chat.searchModels')} spellCheck={false} autoCorrect="off" autoCapitalize="off" onChange={e => setQuery(e.target.value)} />
        </label>
        <div className="composer-model-list">
          {models.length ? (
            <div className="composer-model-group" role="group" aria-label={provider.label}>
              <div className="composer-model-group-label">{provider.label}</div>
              {models.map(model => {
                const active = model === key.model;
                return (
                  <button key={model} type="button" title={model} className={`composer-plus-item composer-model-option ${active ? 'active' : ''}`} role="menuitemradio" aria-checked={active}
                    onClick={() => { actions.setModel(model); setOpen(false); }}>
                    <span className="composer-model-option-main">
                      <span className="composer-model-label">{model}</span>
                      <span className="composer-model-option-meta"><span className="composer-model-option-ctx">{formatTokens(contextWindowOf(model))}</span></span>
                    </span>
                    {active ? <IconCheck size={14} className="composer-model-check" aria-hidden="true" /> : null}
                  </button>
                );
              })}
            </div>
          ) : <div className="composer-model-empty">{t('chat.noModelResults')}</div>}
        </div>
      </div>
    </AnchoredMenu>
  );
}
