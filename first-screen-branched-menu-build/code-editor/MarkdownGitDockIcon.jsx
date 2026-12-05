import React from 'react';
// GitDock: la computadora retro que nos pasaron (computadora_retro_1.svg, figura rellena de 1254 px) redibujada como icono lineal de
// 24×24 para la barra: monitor de esquinas biseladas, pantalla con sus dos reflejos en diagonal, la caja con su botón y su ranura, y
// el teclado en perspectiva (la caja y el teclado se unen: a 15 px no caben por separado). Trazo de 1.8 y color heredado, como los iconos Hugeicons de al lado (el traductor).
export default function MarkdownGitDockIcon({ size = 15 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d="M6.5 2.5h11L20 5v6.5L18.5 13h-13L4 11.5V5z" />
    <rect x="7" y="5.2" width="10" height="5.3" rx="1.2" />
    <path d="M9.5 8.8l1.3-1.7M11.8 8.8l1.3-1.7" />
    <path d="M6 15.6h14v3.3L17.9 21H3.8z" />
    <path d="M7.7 18.3h.6M10.3 18.3h.6M12.9 18.3h.6M15.5 18.3h.6" />
  </svg>;
}
