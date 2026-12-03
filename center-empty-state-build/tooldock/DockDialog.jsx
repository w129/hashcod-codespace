import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

// Ventana de la tooldock sobre un <dialog> nativo (capa superior, foco atrapado y Esc del propio navegador). Cabecera, cuerpo y pie
// siguen la tarjeta «outline» de RepoCard (registro shadcn) y los diálogos de Watermelon UI, con los colores de la plataforma.
export default function DockDialog({ open, onClose, label, wide = false, children, className = '' }) {
  const ref = useRef(null);
  const closeRef = useRef(onClose); closeRef.current = onClose;
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      try { d.showModal(); } catch { d.setAttribute('open', ''); }
      d.querySelector('[data-autofocus]')?.focus();   // showModal enfoca el primer botón (cerrar): el campo principal va primero
    }
    if (!open && d.open) d.close();
  }, [open]);
  useEffect(() => {
    const d = ref.current;
    if (!d) return undefined;
    const cancel = e => { e.preventDefault(); closeRef.current?.(); };
    d.addEventListener('cancel', cancel);
    return () => d.removeEventListener('cancel', cancel);
  }, []);
  return (
    <dialog ref={ref} className={`tdk-dialog${wide ? ' tdk-dialog--wide' : ''} ${className}`} aria-label={label}
      onPointerDown={e => { if (e.target === ref.current) closeRef.current?.(); }}>
      {open ? <div className="tdk-dialog-box">
        <button type="button" className="tdk-dialog-x" aria-label="Cerrar" onClick={() => closeRef.current?.()}><X aria-hidden size={16} strokeWidth={1.75} /></button>
        {children}
      </div> : null}
    </dialog>
  );
}
