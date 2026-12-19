// The composer (PI-Desktop's Composer.tsx + ComposerToolbar/ComposerInput/ComposerPermissionPicker): textarea, Agent/Plan mode chip,
// Auto/Ask permission picker, model chip, context ring and send/stop. Attachments, voice, slash/@ autocomplete, queued prompts and
// plugin transforms have no equivalent in this environment and are not shown.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { actions, useApp } from '../store';
import { IconArrowUp, IconCheck, IconChevronDown, IconListChecks, IconShield, IconStop } from './icons';
import { TooltipButton } from './ui';
import { AnchoredMenu } from './ComposerMenu';
import { ComposerModelPicker } from './ComposerModelPicker';
import { ComposerContextRing } from './ComposerContextRing';
import { PlanApprovalBar } from './PlanApprovalBar';
import { TodoDock } from './TodoDock';

const MIN_HEIGHT = 24, MAX_ROWS = 7;
const MODE_LABEL_KEYS = { agent: 'settings.modeAgent', plan: 'settings.modePlan' };
const PERMISSION_KEYS = { ask: 'chat.permissionAsk', auto: 'chat.permissionAuto' };

function ComposerPermissionPicker({ open, setOpen, onCloseOtherMenus, mode, permission }) {
  const { t } = useTranslation();
  const tip = mode === 'plan' && permission === 'auto' ? `${t('chat.permissionMode')} · ${t('plan.autoWarning')}` : t('chat.permissionMode');
  return (
    <AnchoredMenu className="composer-permission" open={open} onClose={() => setOpen(false)} menuClassName="composer-permission-menu" label={t('chat.permissionMode')} role="menu" align="start" side="top"
      trigger={ref => (
        <TooltipButton ref={ref} type="button" className={`icon-btn mode-chip ${open ? 'active' : ''}`} tooltip={tip} ariaLabel={tip} aria-haspopup="menu" aria-expanded={open}
          onClick={() => { onCloseOtherMenus(); setOpen(o => !o); }}>
          <span className="text-sm">{t(PERMISSION_KEYS[permission])}</span>
          <IconChevronDown size={12} />
        </TooltipButton>
      )}>
      {['ask', 'auto'].map(candidate => (
        <button key={candidate} type="button" role="menuitemradio" aria-checked={permission === candidate} className={`composer-plus-item ${permission === candidate ? 'active' : ''}`}
          onClick={() => { setOpen(false); actions.setPermission(candidate); }}>
          <span className="flex-1 text-left">{t(PERMISSION_KEYS[candidate])}</span>
          {permission === candidate ? <IconCheck size={13} /> : null}
        </button>
      ))}
    </AnchoredMenu>
  );
}

export function Composer({ variant = 'docked' }) {
  const { t } = useTranslation();
  const sessionId = useApp(s => s.activeSessionId), mode = useApp(s => s.mode), permission = useApp(s => s.permission);
  const running = useApp(s => Boolean(s.running)), key = useApp(s => s.key), approval = useApp(s => s.planApproval);
  const hasPlan = useApp(s => Boolean(s.sessions.find(x => x.id === s.activeSessionId)?.plan?.length));
  const [value, setValue] = useState('');
  const [permissionOpen, setPermissionOpen] = useState(false);
  const [composing, setComposing] = useState(false);
  const inputRef = useRef(null), dockRef = useRef(null), publishedRef = useRef(-1);
  const hasDraft = Boolean(value.trim()), approvalPending = Boolean(approval) && approval === sessionId;
  const modelReady = key.configured, sendBlocked = approvalPending;

  useEffect(() => { setValue(''); }, [sessionId]);
  useLayoutEffect(() => {
    const el = inputRef.current; if (!el) return;
    const style = getComputedStyle(el), line = parseFloat(style.lineHeight) || MIN_HEIGHT;
    const chrome = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
    el.style.height = 'auto';
    const next = Math.max(MIN_HEIGHT, Math.min(el.scrollHeight, Math.ceil(line * MAX_ROWS + chrome)));
    el.style.height = `${next}px`;
    el.style.overflowY = el.scrollHeight > next ? 'auto' : 'hidden';
  }, [value]);
  // Keep the transcript's bottom reserve in sync with the dock's real height.
  useEffect(() => {
    const el = dockRef.current; if (!el) return undefined;
    const publish = () => { const h = Math.round(el.getBoundingClientRect().height); if (h === publishedRef.current) return; publishedRef.current = h; document.documentElement.style.setProperty('--composer-dock-height', `${h}px`); };
    publish();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(publish); observer.observe(el);
    return () => observer.disconnect();
  }, [variant]);

  const submit = () => {
    const text = value.trim();
    if (!text || sendBlocked || running) return;
    setValue('');
    void actions.send(text);
  };
  const placeholder = t(variant === 'home' ? 'chat.placeholderHome' : 'chat.placeholder');
  const sendLabel = modelReady ? t('chat.send') : t('settings.addProvider');
  return (
    <div ref={dockRef} className={`composer-dock composer-dock-${variant}`} data-composer-dock={variant}>
      <div className="composer-stack">
        {sessionId && hasPlan ? <TodoDock /> : null}
        {approvalPending ? <PlanApprovalBar /> : null}
        <div className={`composer-shell${sendBlocked ? ' is-gated' : ''}`}>
          <div className="composer-input-wrap">
            <div className="composer-input-stage">
              <textarea ref={inputRef} className="composer-input" rows={1} value={value} placeholder={placeholder} aria-label={placeholder} aria-readonly={sendBlocked} readOnly={sendBlocked} spellCheck={false} autoCorrect="off" autoCapitalize="off" translate="no"
                onChange={e => setValue(e.target.value)}
                onCompositionStart={() => setComposing(true)}
                onCompositionEnd={() => setComposing(false)}
                onKeyDown={e => {
                  // An Enter that confirms an IME candidate must commit text, never send it.
                  if (composing || e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
                }} />
              {value.length === 0 ? <span className="composer-placeholder" aria-hidden="true">{placeholder}</span> : null}
            </div>
          </div>
          <div className="composer-toolbar">
            <div className="composer-left">
              <TooltipButton type="button" className="icon-btn mode-chip composer-mode-chip" data-mode={mode} data-planning={running && mode === 'plan' ? 'true' : undefined}
                tooltip={running && mode === 'plan' ? t('plan.planning') : t('settings.mode')} ariaLabel={running && mode === 'plan' ? t('plan.planning') : t('settings.mode')} disabled={sendBlocked}
                onClick={() => { setPermissionOpen(false); actions.setMode(mode === 'plan' ? 'agent' : 'plan'); }}>
                <span className="composer-mode-chip-face" key={mode}>
                  {mode === 'plan' ? <IconListChecks size={14} /> : <IconShield size={14} />}
                  <span className="composer-mode-chip-label text-sm">{t(MODE_LABEL_KEYS[mode] || MODE_LABEL_KEYS.agent)}</span>
                </span>
              </TooltipButton>
              <ComposerPermissionPicker open={permissionOpen} setOpen={setPermissionOpen} onCloseOtherMenus={() => {}} mode={mode} permission={permission} />
            </div>
            <div className="composer-right">
              <ComposerContextRing />
              <ComposerModelPicker controlsBlocked={sendBlocked} onCloseOtherMenus={() => setPermissionOpen(false)} />
              {running && !hasDraft ? (
                <TooltipButton type="button" className="stop-btn" tooltip={t('chat.stopGenerating')} ariaLabel={t('chat.stopGenerating')} onClick={() => actions.stop()}>
                  <IconStop size={14} />
                </TooltipButton>
              ) : (
                <TooltipButton type="button" className="send-btn" ariaLabel={sendLabel} tooltip={sendLabel} disabled={!hasDraft || sendBlocked || running} onClick={submit}>
                  <IconArrowUp size={15} />
                </TooltipButton>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
