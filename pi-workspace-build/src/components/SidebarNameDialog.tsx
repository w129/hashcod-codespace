// Port of PI-Desktop's SessionRenameDialog/RenameDialog (same DOM and classes). Also used for «new project» and «rename project».
import React, { useEffect, useRef, useState } from 'react';
import { portalToBody } from '../lib/portal-visibility';
import { Button, TooltipButton } from './ui';
import { IconClose, IconPencil } from './icons';

export function SidebarNameDialog({ value = '', title, description, label, hint = '', cancelLabel, saveLabel, savingLabel, maxLength, inputId, dialogId, onClose, onSave, onError }) {
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false), inputRef = useRef(null), dialogRef = useRef(null);
  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null, previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    requestAnimationFrame(() => { inputRef.current?.focus(); inputRef.current?.select(); });
    const onKeyDown = event => {
      if (event.key === 'Escape') { event.preventDefault(); if (!savingRef.current) onClose(); return; }
      if (event.key !== 'Tab') return;
      const focusable = dialogRef.current?.querySelectorAll('input:not([disabled]), button:not([disabled])');
      if (!focusable?.length) return;
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => { window.removeEventListener('keydown', onKeyDown); document.body.style.overflow = previousOverflow; if (previouslyFocused?.isConnected) previouslyFocused.focus(); };
  }, [onClose]);
  const save = async event => {
    event.preventDefault();
    const next = draft.trim();
    if (!next || savingRef.current) return;
    savingRef.current = true; setSaving(true);
    try { await onSave(next); onClose(); } catch (error) { onError?.(error); } finally { savingRef.current = false; setSaving(false); }
  };
  return portalToBody(
    <div className="overlay session-rename-dialog-overlay" role="presentation" onClick={event => { if (event.target === event.currentTarget && !savingRef.current) onClose(); }}>
      <div ref={dialogRef} className="dialog session-rename-dialog" role="dialog" aria-modal="true" aria-labelledby={`${dialogId}-title`} aria-describedby={`${dialogId}-description`} onClick={event => event.stopPropagation()}>
        <div className="session-rename-dialog-head">
          <div className="session-rename-dialog-heading">
            <h2 id={`${dialogId}-title`} className="session-rename-dialog-title"><IconPencil size={16} aria-hidden />{title}</h2>
            <p id={`${dialogId}-description`} className="session-rename-dialog-description">{description}</p>
          </div>
          <TooltipButton type="button" className="session-rename-dialog-close" tooltip={cancelLabel} ariaLabel={cancelLabel} disabled={saving} onClick={onClose}><IconClose size={16} /></TooltipButton>
        </div>
        <form onSubmit={save}>
          <label className="session-rename-dialog-label" htmlFor={inputId}>{label}</label>
          <input className="field-input" ref={inputRef} id={inputId} value={draft} onChange={event => setDraft(Array.from(event.target.value).slice(0, maxLength).join(''))} aria-label={label} spellCheck={false} autoCorrect="off" autoCapitalize="off" disabled={saving} />
          <div className="session-rename-dialog-meta"><span>{hint}</span><span>{Array.from(draft).length}/{maxLength}</span></div>
          <div className="session-rename-dialog-actions">
            <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>{cancelLabel}</Button>
            <Button type="submit" variant="primary" disabled={!draft.trim() || saving}>{saving ? savingLabel : saveLabel}</Button>
          </div>
        </form>
      </div>
    </div>,
  );
}
