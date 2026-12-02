import React from 'react';

// Icono de PdfCraft en el paginador de herramientas (dibujo propio, no es la marca de PdfCraft): una hoja con la esquina doblada y una
// firma, porque la herramienta lee, edita y firma PDF. Relleno con currentColor, como los demás iconos del paginador.
export default function PdfcraftIcon() {
  return <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true" focusable="false">
    <path d="M6 1.5h8.17c.53 0 1.04.21 1.41.59l4.33 4.33c.38.37.59.88.59 1.41V20.5A2.5 2.5 0 0 1 18 23H6a2.5 2.5 0 0 1-2.5-2.5v-16A3 3 0 0 1 6 1.5Zm0 2a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8.5h-3.5A2.5 2.5 0 0 1 13 6V3.5H6Zm9 .91V6c0 .28.22.5.5.5h1.59L15 4.41ZM7.25 10.5h7.5a.75.75 0 0 1 0 1.5h-7.5a.75.75 0 0 1 0-1.5Zm0 3h4.5a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1 0-1.5Zm.06 5.86c.61-.88 1.3-1.86 2.06-1.86.66 0 .95.55 1.12.98.2-.24.48-.48.86-.48.6 0 .87.46 1.05.77.15.26.22.33.35.33.3 0 .74-.33 1.2-.72a.75.75 0 1 1 .98 1.14c-.55.47-1.33 1.08-2.18 1.08-.95 0-1.33-.62-1.55-.99l-.04-.07c-.17.25-.42.56-.9.56-.68 0-.92-.6-1.05-.94l-.03-.08c-.24.22-.52.6-.65.8l-.25.35a.75.75 0 1 1-1.23-.87Z" />
  </svg>;
}
