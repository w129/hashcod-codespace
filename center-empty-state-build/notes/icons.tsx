// Iconos lineales propios de Notas (skills de iconos de .claude/skills): lienzo 24×24, zona viva 20×20, trazo 1.5, uniones y
// remates redondos, radio exterior 2 y radio interior = max(0, 2 − pared) = 1. Keylines: círculo 20, cuadrado 18, rectángulo
// vertical 16×20, horizontal 20×16. Curvas con los nodos en los extremos. Cada icono dice su keyline.
import React from 'react';

type P = { className?: string; title?: string };
const S = ({ children, className, title }: P & { children: React.ReactNode }) => (
  <svg className={`hnt-ico ${className ?? ''}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"
    aria-hidden={title ? undefined : true} role={title ? 'img' : undefined} focusable="false">
    {title ? <title>{title}</title> : null}
    {children}
  </svg>
);

/** Notas (botón de la pantalla de comienzo). Keyline cuadrado 18×18 (3→21): hoja delantera 14×14 con radio 2, hoja de atrás
 * desplazada 4 px (solo su borde superior y derecho, radio 2) y dos renglones. 5 trazos, nodos en los extremos; se lee a 16 px. */
export const NotesIcon = (p: P) => (
  <S {...p}>
    <path d="M7 3h12a2 2 0 0 1 2 2v12" />
    <rect x="3" y="7" width="14" height="14" rx="2" />
    <path d="M6.5 12h7M6.5 15.5h4.5" />
  </S>
);

/** Buscar. Keyline círculo: lente de diámetro 13 + mango a 45°, todo dentro de 20×20. */
export const SearchIcon = (p: P) => <S {...p}><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 5 5" /></S>;
/** Inicio (galería). Keyline cuadrado 18: cuatro tarjetas 7.5×7.5, radio 1 (interior del set). */
export const GalleryIcon = (p: P) => <S {...p}><rect x="3" y="3" width="7.5" height="7.5" rx="1" /><rect x="13.5" y="3" width="7.5" height="7.5" rx="1" /><rect x="3" y="13.5" width="7.5" height="7.5" rx="1" /><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1" /></S>;
/** Lista. Keyline horizontal 20×16. */
export const ListIcon = (p: P) => <S {...p}><path d="M8 6h13M8 12h13M8 18h13" /><path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01" strokeWidth="2.2" /></S>;
/** Llave (Códigos). Keyline círculo: anillo r 4 + vástago con dos dientes. */
export const KeyIcon = (p: P) => <S {...p}><circle cx="8" cy="15.5" r="4.5" /><path d="m11.2 12.3 8.3-8.3M16.5 7l2.5 2.5M14 9.5l2 2" /></S>;
/** Candado. Keyline vertical 16×20: cuerpo 14×10 radio 2, arco con nodos en los extremos. */
export const LockIcon = (p: P) => <S {...p}><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7.5a4 4 0 0 1 8 0V11" /></S>;
/** Estrella (favorito). Keyline círculo; las puntas invaden apenas el margen óptico. */
export const StarIcon = ({ filled, ...p }: P & { filled?: boolean }) => <S {...p}><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" fill={filled ? 'currentColor' : 'none'} /></S>;
/** Reloj (historial). Keyline círculo 18 + agujas. */
export const ClockIcon = (p: P) => <S {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.5 2" /></S>;
/** Papelera. Keyline vertical 16×20: cuerpo con radio 2 abajo, asa con radio 1. */
export const TrashIcon = (p: P) => <S {...p}><path d="M4 6.5h16M9.5 6.5V4.5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2M6 6.5l.9 12.6a2 2 0 0 0 2 1.9h6.2a2 2 0 0 0 2-1.9L18 6.5M10 10.5v6M14 10.5v6" /></S>;
export const PlusIcon = (p: P) => <S {...p}><path d="M12 5v14M5 12h14" /></S>;
export const ChevronIcon = (p: P) => <S {...p}><path d="m9 6 6 6-6 6" /></S>;
export const MoreIcon = (p: P) => <S {...p}><path d="M5.5 12h.01M12 12h.01M18.5 12h.01" strokeWidth="2.6" /></S>;
/** Asa de arrastre: 2×3 puntos. */
export const GripIcon = (p: P) => <S {...p}><path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" strokeWidth="2.4" /></S>;
/** Página. Keyline vertical 16×20: hoja con esquina doblada (radio 2 fuera, 1 en el doblez). */
export const PageIcon = (p: P) => <S {...p}><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v5a1 1 0 0 0 1 1h5" /><path d="M8 13h8M8 17h5" /></S>;
export const CloseIcon = (p: P) => <S {...p}><path d="M6 6l12 12M18 6 6 18" /></S>;
/** Exportar (bajar). Keyline cuadrado 18. */
export const DownloadIcon = (p: P) => <S {...p}><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" /></S>;
export const UploadIcon = (p: P) => <S {...p}><path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" /></S>;
/** Escudo con visto (auditoría). Keyline vertical 16×20. */
export const ShieldIcon = (p: P) => <S {...p}><path d="M12 3 5 6v5.5c0 4.4 3 8 7 9.5 4-1.5 7-5.1 7-9.5V6z" /><path d="m9 12 2.2 2.2L15.5 10" /></S>;
export const CheckIcon = (p: P) => <S {...p}><path d="m5 12.5 4.2 4.2L19 7" /></S>;
/** Copiar. Keyline cuadrado 18: hoja delantera radio 2, trasera con radio 1 (nunca el mismo radio anidado). */
export const CopyIcon = (p: P) => <S {...p}><rect x="8" y="8" width="13" height="13" rx="2" /><path d="M16 8V4a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h4" /></S>;
/** Restaurar (flecha que vuelve). Keyline círculo. */
export const RestoreIcon = (p: P) => <S {...p}><path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5" /><path d="M4 4v4.5h4.5" /></S>;
export const MenuIcon = (p: P) => <S {...p}><path d="M4 7h16M4 12h16M4 17h16" /></S>;
/** Barra lateral (plegar). Keyline horizontal 20×16. */
export const SidebarIcon = (p: P) => <S {...p}><rect x="2" y="4" width="20" height="16" rx="2" /><path d="M9 4v16" /></S>;
export const ImageIcon = (p: P) => <S {...p}><rect x="2" y="4" width="20" height="16" rx="2" /><circle cx="8.5" cy="9.5" r="1.5" /><path d="m21 16-5-5-9 9" /></S>;
export const PlayIcon = (p: P) => <S {...p}><circle cx="12" cy="12" r="9" /><path d="m10 8.5 5.5 3.5-5.5 3.5z" /></S>;
export const LinkIcon = (p: P) => <S {...p}><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1" /><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" /></S>;
export const CodeIcon = (p: P) => <S {...p}><path d="m8 7-5 5 5 5M16 7l5 5-5 5M13.5 4.5l-3 15" /></S>;
export const ExpandIcon = (p: P) => <S {...p}><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></S>;
/** Rayo (motor). Keyline vertical 16×20. */
export const BoltIcon = (p: P) => <S {...p}><path d="M13 2 5 13.5h6L10 22l8-11.5h-6z" /></S>;
export const SparkIcon = (p: P) => <S {...p}><path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8" /></S>;
