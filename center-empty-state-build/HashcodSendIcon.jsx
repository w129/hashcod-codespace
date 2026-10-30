import React from 'react';

// Icon for the Hashcod Send Toolbook tool (circle 18): the "almacenamiento de contenedores" mark supplied
// for this tool, kept as its original single path. Its solid 24×24 silhouette is denser than the
// line icons in the other circles, so the viewBox adds 2.5 units of air on every side: inside the
// Toolbook ring (sized at 62%) it then reads at the same optical weight as its neighbours.
export default function HashcodSendIcon() {
  return <svg viewBox="-2.5 -2.5 29 29" aria-hidden="true" focusable="false" fill="currentColor" stroke="none">
    <path d="m24,6v-3H0v3h1v12H0v3h24v-3h-1V6h1Zm-4,12H4V6h16v12Zm-2-2h-3v-8h3v8Zm-4.5,0h-3v-8h3v8Zm-7.5,0v-8h3v8h-3Z" />
  </svg>;
}
