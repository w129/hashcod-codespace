// Trigger-anchored floating menu (PI-Desktop's components/settings/AnchoredMenu.tsx): portals to <body> as a fixed layer placed from the
// trigger's rect; measured before reveal, closes on outside press / Escape, returns focus to the trigger.
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const MARGIN = 8, GAP = 6;

export function AnchoredMenu({ open, onClose, trigger, anchorRef, children, menuClassName, label, role = 'listbox', className, align = 'start', initialFocus = 'selected', side = 'bottom', onMenuKeyDown, restoreFocus = true }: { open: boolean; onClose: (...args: any[]) => void; trigger?: any; anchorRef?: any; children?: any; menuClassName?: string; label?: string; role?: string; className?: string; align?: string; initialFocus?: string; side?: string; onMenuKeyDown?: (e: any) => void; restoreFocus?: boolean }) {
  const rootRef = useRef(null), triggerRef = useRef(null), menuRef = useRef(null);
  const [position, setPosition] = useState(null);

  useEffect(() => { if (!open) setPosition(null); }, [open]);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) { wasOpen.current = true; return; }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    if (restoreFocus) (anchorRef?.current ?? triggerRef.current)?.focus();
  }, [anchorRef, open, restoreFocus]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = event => { const target = event.target; if (!rootRef.current?.contains(target) && !anchorRef?.current?.contains(target) && !menuRef.current?.contains(target)) onClose(); };
    const onKey = event => { if (event.key !== 'Escape') return; event.preventDefault(); event.stopPropagation(); onClose(); };
    window.addEventListener('mousedown', onPointer);
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('mousedown', onPointer); window.removeEventListener('keydown', onKey, true); };
  }, [anchorRef, onClose, open]);

  const updatePosition = useCallback(() => {
    const anchor = anchorRef?.current ?? triggerRef.current, menu = menuRef.current;
    if (!anchor || !menu) return;
    const rect = anchor.getBoundingClientRect();
    if (rect.bottom <= 0 || rect.top >= window.innerHeight) { onClose(); return; }
    const w = menu.offsetWidth, h = menu.offsetHeight;
    const maxLeft = Math.max(MARGIN, window.innerWidth - w - MARGIN);
    const left = Math.min(Math.max(MARGIN, align === 'end' ? rect.right - w : rect.left), maxLeft);
    const below = rect.bottom + GAP, above = rect.top - h - GAP, maxTop = Math.max(MARGIN, window.innerHeight - h - MARGIN);
    const preferred = side === 'top' ? above : below, fallback = side === 'top' ? below : above;
    const fits = v => v >= MARGIN && v <= maxTop;
    const top = fits(preferred) ? preferred : fits(fallback) ? fallback : Math.min(Math.max(MARGIN, preferred), maxTop);
    setPosition(prev => (prev && prev.top === top && prev.left === left ? prev : { top, left }));
  }, [align, anchorRef, onClose, side]);

  useLayoutEffect(() => { if (!open) return undefined; const frame = window.requestAnimationFrame(updatePosition); return () => window.cancelAnimationFrame(frame); }, [open, children, updatePosition]);
  useEffect(() => {
    if (!open || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(updatePosition);
    if (menuRef.current) observer.observe(menuRef.current);
    return () => observer.disconnect();
  }, [open, updatePosition]);
  useEffect(() => {
    if (!open || !position || initialFocus === 'none') return undefined;
    const frame = window.requestAnimationFrame(() => {
      const menu = menuRef.current; if (!menu) return;
      if (initialFocus === 'input') { menu.querySelector('input:not([disabled])')?.focus(); return; }
      (menu.querySelector('[aria-selected="true"]:not([disabled])') ?? menu.querySelector('button:not([disabled])'))?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [initialFocus, open, position]);
  useEffect(() => {
    if (!open) return undefined;
    const onViewportChange = event => { if (event.target instanceof Node && menuRef.current?.contains(event.target)) return; updatePosition(); };
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    return () => { window.removeEventListener('resize', onViewportChange); window.removeEventListener('scroll', onViewportChange, true); };
  }, [open, updatePosition]);

  return (
    <div className={className} ref={rootRef}>
      {trigger(triggerRef)}
      {open ? createPortal(
        <div ref={menuRef} className={`${menuClassName}${position ? ' is-open' : ''}`} role={role} aria-label={label} onKeyDown={onMenuKeyDown} style={position ? { top: `${position.top}px`, left: `${position.left}px` } : undefined}>{children}</div>,
        document.body,
      ) : null}
    </div>
  );
}
