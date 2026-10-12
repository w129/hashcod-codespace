// Port of PI-Desktop's Toast.tsx (same DOM/classes): body-level stack reading store.toasts.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useApp } from '../store';
import { IconCircleAlert, IconCircleCheck, IconClose, IconInfo, IconTriangleAlert } from './icons';
import { TooltipButton } from './ui';

const VARIANT_ICON = { info: IconInfo, success: IconCircleCheck, warning: IconTriangleAlert, error: IconCircleAlert };
const DURATION = 4000;
const dismissToast = id => useApp.setState(s => ({ toasts: s.toasts.filter(t => t.id !== id) }));

function ToastCard({ item }) {
  const { t } = useTranslation();
  const [closing, setClosing] = useState(false);
  const remainingRef = useRef(DURATION), startedAtRef = useRef(0), timerRef = useRef(null);
  const beginClose = useCallback(() => setClosing(true), []);
  const pauseTimer = useCallback(() => {
    if (timerRef.current === null) return;
    window.clearTimeout(timerRef.current); timerRef.current = null;
    remainingRef.current -= Date.now() - startedAtRef.current;
  }, []);
  const resumeTimer = useCallback(() => {
    if (closing) return;
    startedAtRef.current = Date.now();
    timerRef.current = window.setTimeout(beginClose, Math.max(remainingRef.current, 0));
  }, [closing, beginClose]);
  useEffect(() => { resumeTimer(); return pauseTimer; }, [resumeTimer, pauseTimer]);
  const variant = VARIANT_ICON[item.variant] ? item.variant : 'info';
  const Icon = VARIANT_ICON[variant];
  return (
    <div className={`toast ${variant}${closing ? ' closing' : ''}`} role={variant === 'error' || variant === 'warning' ? 'alert' : 'status'} onMouseEnter={pauseTimer} onMouseLeave={resumeTimer} onAnimationEnd={e => { if (e.animationName === 'toast-out') dismissToast(item.id); }}>
      <span className="toast-icon" aria-hidden><Icon size={16} /></span>
      <span className="toast-message selectable">{item.text}</span>
      <TooltipButton type="button" className="toast-dismiss" tooltip={t('toast.dismiss')} ariaLabel={t('toast.dismiss')} onClick={beginClose}><IconClose size={13} /></TooltipButton>
    </div>
  );
}

/** Global toast stack — attached to the body so a dialog scrim never covers it. */
export function ToastHost() {
  const toasts = useApp(s => s.toasts);
  const [host, setHost] = useState(null);
  useEffect(() => { const element = document.createElement('div'); document.body.append(element); setHost(element); return () => element.remove(); }, []);
  if (!host) return null;
  return createPortal(<div className="toast-viewport" aria-live="polite">{toasts.map(item => <ToastCard key={item.id} item={item} />)}</div>, host);
}
