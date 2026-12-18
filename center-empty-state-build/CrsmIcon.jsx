import React from 'react';

// Icono de la página CRSM (/CRSM/ipv6/…): el mismo favicon que sirve ccs-botica/botica-go/main.go en /CRSM/favicon.svg
// (cuadro #09090b con la gota blanca). Copiado tal cual para que el botón 1 del paginador se vea igual que la pestaña de esa página.
export default function CrsmIcon() {
  return <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false">
    <rect width="24" height="24" rx="6" fill="#09090b" />
    <path fill="#ffffff" d="M15.44 4.21a4.8 4.8 0 0 0-3.42 1.42L6.63 11a4.84 4.84 0 0 0 6.84 6.84l5.39-5.39a4.84 4.84 0 0 0-3.42-8.24z" />
  </svg>;
}
