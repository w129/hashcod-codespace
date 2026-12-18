import React from 'react';

// Icono del botón Issue ticket: «ph:ticket-fill» de Phosphor Icons (MIT, https://phosphoricons.com), elegido en Icônes
// (https://github.com/made-in-common/icones). Relleno, como los botones vecinos de la barra (Constancias, Formularios, Manual).
export default function IssueTicketIcon({ size = 16 }) {
  return <svg viewBox="0 0 256 256" width={size} height={size} aria-hidden="true" focusable="false" fill="currentColor" stroke="none">
    <path d="M232 104a8 8 0 0 0 8-8V64a16 16 0 0 0-16-16H32a16 16 0 0 0-16 16v32a8 8 0 0 0 8 8a24 24 0 0 1 0 48a8 8 0 0 0-8 8v32a16 16 0 0 0 16 16h192a16 16 0 0 0 16-16v-32a8 8 0 0 0-8-8a24 24 0 0 1 0-48M32 167.2a40 40 0 0 0 0-78.4V64h56v128H32Z" />
  </svg>;
}
