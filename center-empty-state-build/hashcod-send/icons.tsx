import React from 'react';

// Icons supplied by the platform owner for Hashcod Send's viewers, kept as their original single paths.
// CodeViewIcon (escaneo-qr.svg): the button that opens a source/data file (JSON, JS, Python…) in the code viewer.
export function CodeViewIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="currentColor" stroke="none">
    <path d="m0,10h24v3H0v-3Zm3,10.5v-3.5H0v3.5c0,1.93,1.57,3.5,3.5,3.5h3.5v-3h-3.5c-.276,0-.5-.224-.5-.5Zm18,0c0,.276-.224.5-.5.5h-3.5v3h3.5c1.93,0,3.5-1.57,3.5-3.5v-3.5h-3v3.5Zm-.5-20.5h-3.5v3h3.5c.276,0,.5.224.5.5v3.5h3v-3.5c0-1.93-1.57-3.5-3.5-3.5ZM3,3.5c0-.276.224-.5.5-.5h3.5V0h-3.5C1.57,0,0,1.57,0,3.5v3.5h3v-3.5Z" />
  </svg>;
}

// PdfViewIcon (archivo-pdf.svg): the button that opens a PDF in the PDF viewer.
export function PdfViewIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="currentColor" stroke="none">
    <path d="M16.38,0H5c-1.65,0-3,1.35-3,3V24H22V5.66L16.38,0Zm-2.38,3v5h5v4H5V3H14ZM5,15h1.97c1.11,0,2.01,.89,2.01,1.98s-.9,1.98-2.01,1.98h-.72v2.03h-1.25v-6Zm9,4.02c0,1.09-.89,1.98-2,1.98h0c-.27,0-.52,0-.75,0h-1.25s0-6,0-6h1.25c.23,0,.48,0,.75,0h0c1.11,0,2,.89,2,1.98v2.03Zm5-2.77h-2.75v1.47s1.75,0,1.75,0v1.25h-1.75v2.03h-1.25v-6h4v1.25Zm-6.25,.75v2c0,.45-.36,.75-.75,.75-.14,0-.43,0-.75,0v-3.5c.32,0,.61,0,.75,0,.39,0,.75,.3,.75,.75Zm-6.49,.72v-1.47s.71,0,.71,0c.41,0,.76,.34,.76,.73s-.35,.73-.76,.73h-.71Z" />
  </svg>;
}

// NoteIcon (editar.svg): the package's note button — the sender taps it to add/edit the note, the
// receiver taps it to read it.
export function NoteIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="currentColor" stroke="none">
    <path d="M9.828,20H4V14.172l.586-.586L18.172,0H3A3,3,0,0,0,0,3V24H17V17h7V5.828Z" />
    <polygon points="19 23.414 23.414 19 19 19 19 23.414" />
    <path d="M6,18H9L23.379,3.621a2.121,2.121,0,0,0-3-3L6,15Z" />
  </svg>;
}
