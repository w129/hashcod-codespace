import React from 'react';

// Icono original de PdfCraft (storytold/pdfcraft, assets/app-icon: la cabeza de león grabada sobre el rojo #b70228 de la app; obra
// del autor del proyecto, MIT OR Apache-2.0). Es el PNG de 128 px de su tema hicolor, el mismo que ya usa el instalador
// (assets/pdfcraft/icon.png); a 28 px se ve nítido también en pantallas 2x y 4x. Decorativo: el botón lleva su propia etiqueta.
export default function PdfcraftIcon() {
  return <img className="hashcod-tool-pager__img" src="/assets/pdfcraft/icon.png" width="28" height="28" alt="" draggable="false" decoding="async" />;
}
