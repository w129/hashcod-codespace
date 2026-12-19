import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import DesignSystemIcon from './DesignSystemIcon';
import './tokenization.css';
import './design-tokens.css';
import './design-system-tool.css';

// Sistema de Diseño: a live, working style-guide for this platform's own token set
// (design-tokens.css) — structured the way GitHub's Primer documents its system (semantic color
// roles with an emphasis/muted tier, a 4px spacing scale, a rem typography scale, button
// variants/sizes), but with Hashcod's own colors and values. Clicking any swatch or scale row
// copies its CSS variable and value — the same tokens used across the platform's tool shells
// (.htk-* classes).

const COLOR_GROUPS = [
  { title: 'Texto', tokens: [
    ['--hc-fg-default', 'Texto por defecto'],
    ['--hc-fg-muted', 'Texto secundario'],
    ['--hc-fg-disabled', 'Texto deshabilitado'],
  ] },
  { title: 'Fondo', tokens: [
    ['--hc-bg-default', 'Fondo por defecto'],
    ['--hc-bg-muted', 'Fondo suave'],
    ['--hc-bg-inset', 'Fondo hundido'],
    ['--hc-bg-emphasis', 'Fondo enfatizado'],
  ] },
  { title: 'Borde', tokens: [
    ['--hc-border-default', 'Borde por defecto'],
    ['--hc-border-muted', 'Borde suave'],
    ['--hc-border-emphasis', 'Borde enfatizado'],
  ] },
  { title: 'Acento y semántica', tokens: [
    ['--hc-accent', 'Acento'],
    ['--hc-accent-muted', 'Acento suave'],
    ['--hc-success', 'Éxito'],
    ['--hc-success-muted', 'Éxito suave'],
    ['--hc-warning', 'Advertencia'],
    ['--hc-warning-muted', 'Advertencia suave'],
    ['--hc-danger', 'Peligro'],
    ['--hc-danger-muted', 'Peligro suave'],
  ] },
];

const TYPE_SCALE = [
  ['--hc-text-2xl', 'xs 2xl · Display'],
  ['--hc-text-xl', 'xl · Título grande'],
  ['--hc-text-lg', 'lg · Título mediano'],
  ['--hc-text-md', 'md · Cuerpo'],
  ['--hc-text-sm', 'sm · Cuerpo chico'],
  ['--hc-text-xs', 'xs · Caption'],
];

const SPACE_SCALE = ['--hc-space-1', '--hc-space-2', '--hc-space-3', '--hc-space-4', '--hc-space-5', '--hc-space-6'];

const BUTTON_VARIANTS = ['primary', 'default', 'invisible', 'danger'];
const BUTTON_SIZES = ['small', 'medium', 'large'];

function readVar(name) {
  if (typeof window === 'undefined') return '';
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export default function DesignSystemTool({ onClose }) {
  const reduce = useReducedMotion();
  const [notice, setNotice] = useState('');
  const [variant, setVariant] = useState('primary');
  const [size, setSize] = useState('medium');

  const copyToken: ((name: string, label?: string) => Promise<void>) & { _t?: number } = async (name, label) => {
    const value = readVar(name);
    try {
      await navigator.clipboard.writeText(`${name}: ${value};`);
      setNotice(`${label || name} copiado (${value}).`);
    } catch {
      setNotice('No se pudo copiar.');
    }
    window.clearTimeout(copyToken._t);
    copyToken._t = window.setTimeout(() => setNotice(''), 2200);
  };

  return createPortal(<div className="htk-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <motion.section className="htk-shell htk-shell--wide hds" role="dialog" aria-modal="true" aria-labelledby="hds-title"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: .985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: reduce ? 0 : .2 }}>
      <header className="htk-header">
        <div className="htk-title-group"><span className="htk-mark"><DesignSystemIcon /></span>
          <div><span className="htk-eyebrow">Hashcod · Sistema de Diseño</span><h2 id="hds-title">Tokens de color, tipografía y espaciado</h2></div></div>
        <button className="htk-icon-button" type="button" aria-label="Cerrar" onClick={onClose}>×</button>
      </header>
      <div className="hds-scroll htk-scroll">
        <section className="hds-section">
          <h3 className="hds-section-title">Color</h3>
          <p className="htk-muted">Tocá cualquier color para copiar su variable y valor.</p>
          {COLOR_GROUPS.map(group => <div key={group.title} className="hds-group">
            <span className="hds-group-title">{group.title}</span>
            <div className="hds-swatch-row">
              {group.tokens.map(([name, label]) => <button key={name} type="button" className="hds-swatch" style={{ background: `var(${name})` }}
                onClick={() => copyToken(name, label)} title={`${label} — ${name}`} aria-label={`Copiar ${label}`} />)}
            </div>
          </div>)}
        </section>

        <section className="hds-section">
          <h3 className="hds-section-title">Tipografía</h3>
          <p className="htk-muted">Escala en rem, con el stack sans del platform.</p>
          <div className="hds-type-list">
            {TYPE_SCALE.map(([name, label]) => <button key={name} type="button" className="hds-type-row" onClick={() => copyToken(name, label)}>
              <span className="hds-type-sample" style={{ fontSize: `var(${name})`, fontFamily: 'var(--hc-font-sans)' }}>Hashcod Codespace</span>
              <span className="hds-type-label">{label}</span>
            </button>)}
          </div>
        </section>

        <section className="hds-section">
          <h3 className="hds-section-title">Espaciado</h3>
          <p className="htk-muted">Base de 4px.</p>
          <div className="hds-space-list">
            {SPACE_SCALE.map(name => <button key={name} type="button" className="hds-space-row" onClick={() => copyToken(name)}>
              <span className="hds-space-bar" style={{ width: `var(${name})` }} />
              <span className="hds-space-label">{name}</span>
            </button>)}
          </div>
        </section>

        <section className="hds-section">
          <h3 className="hds-section-title">Botón</h3>
          <div className="hds-controls">
            <div className="hds-control-group" role="group" aria-label="Variante">
              {BUTTON_VARIANTS.map(value => <button key={value} type="button" className={`hds-chip ${variant === value ? 'hds-chip--active' : ''}`} onClick={() => setVariant(value)}>{value}</button>)}
            </div>
            <div className="hds-control-group" role="group" aria-label="Tamaño">
              {BUTTON_SIZES.map(value => <button key={value} type="button" className={`hds-chip ${size === value ? 'hds-chip--active' : ''}`} onClick={() => setSize(value)}>{value}</button>)}
            </div>
          </div>
          <div className="hds-button-stage">
            <button type="button" className={`hds-demo-button hds-demo-button--${variant} hds-demo-button--${size}`}>
              Acción de ejemplo
            </button>
          </div>
        </section>
      </div>
      {notice ? <footer className="htk-footer"><span className="htk-notice" role="status">{notice}</span></footer> : null}
    </motion.section>
  </div>, document.body);
}
