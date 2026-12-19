// Ventanita que se abre hacia abajo desde un botón del editor (menú (+) Crear, títulos, tabla, avisos, controles de escritura).
// Se pinta en <body> con posición fija bajo su botón —las barras del editor se desplazan de lado y recortarían un menú normal—,
// sigue al botón al desplazar, se cierra al tocar fuera, con Esc (devuelve el foco al botón) o con Tab. Patrón Popover/DropdownMenu
// de shadcn/ui (Radix, MIT) con el acabado de los menús de Watermelon UI (entrada suave desde arriba; sin ella con «reducir movimiento»).
import React from 'react';
import { createPortal } from 'react-dom';

export default function Popover({ anchor, onClose, dark, width = 288, className = '', role = 'menu', label, children, onKeyDown, keepTab=false, placement = 'bottom', focusFirst = '[role="menuitem"]:not([aria-disabled="true"]), [role="menuitemcheckbox"], [role="menuitemradio"][aria-checked="true"], [role="gridcell"]' }: { anchor?: any; onClose: (refocus?: any) => void; dark?: boolean; width?: number; className?: string; role?: string; label?: string; children?: any; onKeyDown?: (e: any) => void; [key: string]: any }) {
  const panel = React.useRef(null);
  const [pos, setPos] = React.useState(null);
  const place = React.useCallback(() => {
    // Si el botón se rehízo (el editor lo vuelve a pintar), la ventanita se queda donde estaba.
    if (anchor.current && anchor.current.isConnected === false) return;
    const r = anchor.current?.getBoundingClientRect(); if (!r) return;
    const w = Math.min(width, window.innerWidth - 16), left = Math.round(Math.max(8, Math.min(r.left, window.innerWidth - w - 8)));
    // Hacia la derecha del botón (el icono del título, en el canal de números); si no cabe a la derecha, se recorre hacia dentro.
    if (placement === 'right') {
      const h = Math.min(panel.current?.scrollHeight || 0, window.innerHeight - 16);
      const top = Math.round(Math.max(8, Math.min(r.top - 8, window.innerHeight - (h || 320) - 8)));
      setPos({ top, left: Math.round(Math.max(8, Math.min(r.right + 8, window.innerWidth - w - 8))), width: w, maxHeight: window.innerHeight - top - 8, side: true });
      return;
    }
    // Hacia abajo; solo si abajo no cabe y arriba sí (el botón está al pie de la pantalla), hacia arriba.
    const h = panel.current?.scrollHeight || 0, below = window.innerHeight - r.bottom - 14, above = r.top - 14;
    if (h && h > below && above > below) setPos({ top: Math.round(Math.max(8, r.top - 6 - Math.min(h, above))), left, width: w, maxHeight: above, up: true });
    else setPos({ top: Math.round(r.bottom + 6), left, width: w, maxHeight: Math.max(160, below) });
  }, [anchor, width, placement]);
  React.useLayoutEffect(place, [place]);
  React.useLayoutEffect(() => { if (pos && !pos.measured) { place(); setPos(p => p && { ...p, measured: true }); } }, [Boolean(pos)]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => {
    // composedPath: el botón puede vivir dentro del Shadow DOM del editor (allí e.target es el anfitrión, no el botón).
    const away = e => { const path = e.composedPath?.() || [e.target]; if (!path.includes(panel.current) && !(anchor.current && path.includes(anchor.current)) && !panel.current?.contains(e.target)) onClose(false); };
    window.addEventListener('resize', place); window.addEventListener('scroll', place, true); document.addEventListener('pointerdown', away, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); document.removeEventListener('pointerdown', away, true); };
  }, [place, onClose, anchor]);
  React.useEffect(() => { if (pos) panel.current?.querySelector(focusFirst)?.focus(); }, [Boolean(pos)]); // eslint-disable-line react-hooks/exhaustive-deps
  const keys = e => {
    onKeyDown?.(e);
    if (e.defaultPrevented) return;
    const all = [...panel.current.querySelectorAll('[role="menuitem"]:not([aria-disabled="true"]), [role="menuitemcheckbox"], [role="menuitemradio"]')];
    const i = all.indexOf(document.activeElement);
    const go = j => { e.preventDefault(); all[(j + all.length) % all.length]?.focus(); };
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(true); }
    else if (e.key === 'Tab' && keepTab) { const fields=[...panel.current.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled)')]; const i=fields.indexOf(document.activeElement); if(fields.length&&(e.shiftKey?i<=0:i===fields.length-1)){e.preventDefault();fields[e.shiftKey?fields.length-1:0].focus();} }
    else if (e.key === 'Tab') onClose(false);
    else if (!all.length || i < 0 && !['ArrowDown', 'ArrowUp'].includes(e.key)) return;
    else if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i < 0 ? all.length - 1 : i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(all.length - 1);
  };
  if (!pos) return null;
  const { up, measured, side, ...style } = pos;
  return createPortal(<div ref={panel} className={`hce-create ${className}${dark ? ' is-dark' : ''}${up ? ' is-up' : ''}${side ? ' is-side' : ''}`} role={role} aria-label={label} style={style} onKeyDown={keys}>{children}</div>, document.body);
}
