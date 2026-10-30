import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';

// Full-height sheet above the Hashcod Send dialog, shared by the code viewer and the PDF viewer.
// Escape closes the viewer only (captured before the tool's own Escape handler); focus moves into the
// sheet on open and returns to the button that opened it on close.
export default function ViewerShell({ icon, title, subtitle, actions, onClose, children, label }) {
  const reduce = useReducedMotion();
  const closeRef = useRef(null);
  useEffect(() => {
    const opener = document.activeElement;
    closeRef.current?.focus();
    const onKey = event => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, [onClose]);

  return createPortal(<div className="hsv-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <motion.section className="hsv" role="dialog" aria-modal="true" aria-label={label}
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: reduce ? 0 : .18, ease: [.2, .7, .2, 1] }}>
      <header className="hsv-head">
        <span className="hsv-mark" aria-hidden="true">{icon}</span>
        <div className="hsv-titles">
          <h2 className="hsv-title" title={title}>{title}</h2>
          {subtitle && <p className="hsv-subtitle">{subtitle}</p>}
        </div>
        <div className="hsv-actions">{actions}</div>
        <button ref={closeRef} type="button" className="hsv-close" onClick={onClose} aria-label="Cerrar visor">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>
      </header>
      <div className="hsv-body">{children}</div>
    </motion.section>
  </div>, document.body);
}
