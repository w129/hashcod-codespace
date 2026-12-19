// Icono de una página o de un destacado, en sus tres formatos (como en Notion): emoji, icono del set de Lucide con color
// («icon:<nombre>:<color>») o imagen subida (data URL). El set completo de Lucide pesa: se carga aparte, una sola vez, solo
// cuando hace falta pintar uno de sus iconos o abrir la pestaña «Iconos».
import React, { useEffect, useState } from 'react';
import type { IconNode } from './iconData';

export const ICON_COLORS = ['default', 'gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'] as const;
export type IconColor = (typeof ICON_COLORS)[number];

export type ParsedIcon = { kind: 'none' } | { kind: 'emoji'; text: string } | { kind: 'image'; src: string } | { kind: 'lucide'; name: string; color: IconColor };

const ICON_RE = /^icon:([a-z0-9]+(?:-[a-z0-9]+)*):(default|gray|brown|orange|yellow|green|blue|purple|pink|red)$/;

export function parseIcon(icon: string | undefined): ParsedIcon {
  if (!icon) return { kind: 'none' };
  if (icon.startsWith('data:image/')) return { kind: 'image', src: icon };
  const m = ICON_RE.exec(icon);
  if (m) return { kind: 'lucide', name: m[1], color: m[2] as IconColor };
  if (icon.startsWith('icon:') || icon.startsWith('data:')) return { kind: 'none' };
  return { kind: 'emoji', text: icon };
}

export const lucideIcon = (name: string, color: IconColor): string => `icon:${name}:${color}`;

/** Texto para lugares que solo admiten texto (títulos de pestaña, avisos): el emoji o nada. */
export const iconText = (icon: string | undefined): string => { const p = parseIcon(icon); return p.kind === 'emoji' ? p.text : ''; };

// ---------------------------------------------------------------- carga del set de Lucide (una vez)

type LucideSet = typeof import('./iconSets/lucide');
let lucide: LucideSet | null = null;
let loading: Promise<LucideSet> | null = null;
const waiters = new Set<() => void>();

export function loadLucide(): Promise<LucideSet> {
  if (lucide) return Promise.resolve(lucide);
  if (!loading) {
    loading = import('./iconSets/lucide').then(m => { lucide = m; waiters.forEach(w => w()); return m; }, e => { loading = null; throw e; });
  }
  return loading;
}

/** El set de Lucide si ya está cargado; si no, lo pide y vuelve a pintar al llegar. */
export function useLucide(need = true): LucideSet | null {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!need || lucide) return;
    const w = () => tick(n => n + 1);
    waiters.add(w);
    void loadLucide().catch(() => { /* sin red: queda el hueco; el selector muestra el error con su botón de reintentar */ });
    return () => { waiters.delete(w); };
  }, [need]);
  return lucide;
}

export function LucideSvg({ nodes, className = '' }: { nodes: readonly IconNode[]; className?: string }) {
  return (
    <svg className={`hnt-ico ${className}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {nodes.map(([tag, attrs], i) => React.createElement(tag, { key: i, ...attrs }))}
    </svg>
  );
}

/** Pinta el icono guardado; `fallback` cuando no hay (p. ej. el icono de página). */
export function Glyph({ icon, fallback = null, className = '' }: { icon: string | undefined; fallback?: React.ReactNode; className?: string }) {
  const p = parseIcon(icon);
  const set = useLucide(p.kind === 'lucide');
  switch (p.kind) {
    case 'emoji': return <span className={`hnt-glyph ${className}`}>{p.text}</span>;
    case 'image': return <img className={`hnt-glyph hnt-glyph-img ${className}`} src={p.src} alt="" draggable={false} />;
    case 'lucide': {
      const nodes = set?.LUCIDE_ALL[p.name];
      return <span className={`hnt-glyph hnt-glyph-icon hnt-ic-${p.color} ${className}`}>{nodes ? <LucideSvg nodes={nodes} /> : null}</span>;
    }
    default: return fallback ? <>{fallback}</> : null;
  }
}
