import React from 'react';

// Icono de la página /ninjatrader8: el monitor de /favicon-tab.svg (el que usa ninjatrader8-page.php en su pestaña), con el
// mismo recorte de 460 px y los mismos trazos; aquí en currentColor para que se lea negro sobre el mosaico blanco del paginador.
export default function NinjaTraderIcon() {
  return <svg viewBox="26 34 460 460" width="24" height="24" fill="none" aria-hidden="true" focusable="false">
    <path d="M128 344H80C60.118 344 44 327.882 44 308V104C44 84.118 60.118 68 80 68H432C451.882 68 468 84.118 468 104V308C468 327.882 451.882 344 432 344H384" stroke="currentColor" strokeWidth="34" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M247.5 278.5C251.2 272.1 260.8 272.1 264.5 278.5L380.5 448.2C384.5 454.9 379.7 460 372 460H140C132.3 460 127.5 454.9 131.5 448.2L247.5 278.5Z" fill="currentColor" />
  </svg>;
}
