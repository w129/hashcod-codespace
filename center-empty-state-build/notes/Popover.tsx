// Ventanita flotante anclada a un rectángulo (menús «/», bloque, iconos, portada). Se queda dentro de la pantalla, se cierra con
// Escape o al tocar fuera, y devuelve el foco a quien la abrió. Patrón de menú de Watermelon UI / Radix adaptado a los tokens hnt.
import React, { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface Anchor { top: number; left: number; bottom: number; right: number; width: number; height: number }
export const anchorOf = (el: Element | null): Anchor | null => {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { top: r.top, left: r.left, bottom: r.bottom, right: r.right, width: r.width, height: r.height };
};

export function Popover({ anchor, onClose, children, className = '', label, placement = 'below', container }: {
  anchor: Anchor; onClose: () => void; children: React.ReactNode; className?: string; label: string;
  placement?: 'below' | 'above' | 'right'; container: HTMLElement | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight, vw = window.innerWidth, vh = window.innerHeight, gap = 6;
    let top = placement === 'above' ? anchor.top - h - gap : placement === 'right' ? anchor.top : anchor.bottom + gap;
    let left = placement === 'right' ? anchor.right + gap : anchor.left;
    if (top + h > vh - 8) top = Math.max(8, anchor.top - h - gap);
    if (top < 8) top = Math.min(vh - h - 8, anchor.bottom + gap);
    if (left + w > vw - 8) left = Math.max(8, vw - w - 8);
    setPos({ top: Math.max(8, top), left: Math.max(8, left) });
  }, [anchor, placement]);
  useLayoutEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const down = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('keydown', key, true);
      if (opener && document.contains(opener) && !opener.isContentEditable) opener.focus({ preventScroll: true });
    };
  }, [onClose]);
  const node = (
    <div ref={ref} className={`hnt-pop ${className}`} role="dialog" aria-label={label}
      style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999, visibility: pos ? 'visible' : 'hidden' }}>
      {children}
    </div>
  );
  return container ? createPortal(node, container) : node;
}

const EMOJIS = ['📄', '📝', '📌', '📎', '🔑', '🔒', '💡', '⭐', '✅', '⚠️', '❗', 'ℹ️', '🔥', '🚀', '🎯', '🧠', '📚', '📊', '📈', '🗂️',
  '🗓️', '⏰', '🧩', '🛠️', '⚙️', '💻', '🖥️', '📱', '🌐', '🔗', '✉️', '💬', '🎨', '🎬', '🎵', '📷', '🏠', '🏢', '🌱', '🌙',
  '☀️', '🌈', '❤️', '💰', '🧾', '🛒', '✈️', '🍀', '🐛', '🧪', '📦', '🏁'];

export function EmojiPicker({ value, onPick, onRemove }: { value?: string; onPick: (e: string) => void; onRemove?: () => void }) {
  return (
    <div className="hnt-emoji">
      <div className="hnt-pop-head"><span>Icono</span>{onRemove ? <button type="button" className="hnt-link-btn" onClick={onRemove}>Quitar</button> : null}</div>
      <div className="hnt-emoji-grid" role="listbox" aria-label="Elige un icono">
        {EMOJIS.map(e => (
          <button key={e} type="button" role="option" aria-selected={e === value} className={e === value ? 'is-on' : ''} onClick={() => onPick(e)}>{e}</button>
        ))}
      </div>
    </div>
  );
}
