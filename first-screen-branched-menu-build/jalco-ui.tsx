/**
 * jalco-ui — StatusIndicator, Kbd y Stepper
 * by Justin Levine (ui.justinlevine.me), MIT — portados a este bundle de React + esbuild sin Tailwind: las clases utilitarias del
 * original pasaron a info-center.css (.jui-*), con los mismos estados, tamaños y anatomía. Textos en español; la animación del
 * punto respeta prefers-reduced-motion. Sin dependencias externas.
 */
import React from 'react';

/** Estado operativo con punto de color y etiqueta (status pages, cabeceras). */
export const STATUS_LABELS = {
  operational: 'Operativo', degraded: 'Lento', 'partial-outage': 'Fallo parcial', 'major-outage': 'Caído',
  maintenance: 'Mantenimiento', incident: 'Incidencia', unknown: 'Comprobando…',
};
export function StatusIndicator({ status = 'unknown', label, size = 'md', className = '', ...props }) {
  const text = label ?? STATUS_LABELS[status] ?? STATUS_LABELS.unknown;
  return <span data-slot="status-indicator" data-status={status} role="status" aria-label={text} className={`jui-status jui-status--${size} ${className}`} {...props}>
    <span data-slot="status-dot" className="jui-status-dot" aria-hidden="true"><span className="jui-status-ping" /></span>
    <span className="jui-status-text">{text}</span>
  </span>;
}

/** Tecla con forma de keycap (perfil «raised» del original). Se combinan varias <Kbd> para atajos. */
export function Kbd({ children, size = 'md', className = '', ...props }) {
  return <kbd className={`jui-kbd jui-kbd--${size} ${className}`} {...props}>{children}</kbd>;
}

/** Pasos numerados con línea de conexión vertical; estado default | active | completed. */
export function Stepper({ children, className = '', ...props }) {
  const items = React.Children.toArray(children).filter(Boolean);
  return <div data-slot="stepper" className={`jui-stepper ${className}`} {...props}>
    {items.map((child, index) => React.cloneElement(child as any, { step: (child as any).props.step ?? index + 1, last: index === items.length - 1 }))}
  </div>;
}
export function StepperItem({ title, description, step = 1, status = 'default', icon, children, last = false, className = '', ...props }: { title: React.ReactNode; description?: React.ReactNode; step?: number; status?: string; icon?: React.ReactNode; children?: React.ReactNode; last?: boolean; className?: string; [key: string]: any }) {
  return <div data-slot="stepper-item" data-status={status} className={`jui-step${last ? ' is-last' : ''} ${className}`} {...props}>
    <div className="jui-step-rail" aria-hidden="true">
      <span className="jui-step-circle">{status === 'completed'
        ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
        : icon ?? step}</span>
      {!last && <span className="jui-step-line" />}
    </div>
    <div className="jui-step-body">
      <p className="jui-step-title">{title}{status === 'completed' && <span className="jui-visually-hidden"> (hecho)</span>}</p>
      {description && <p className="jui-step-description">{description}</p>}
      {children && <div className="jui-step-content">{children}</div>}
    </div>
  </div>;
}
