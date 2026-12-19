import React from 'react';

// Icon of the ninth Toolbook tool (Escáner OCR): a page with text lines under a scanning beam, between four corner marks (stroke uses currentColor).
export default function OcrIcon() {
  return <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 15V9a3 3 0 0 1 3-3h6 M33 6h6a3 3 0 0 1 3 3v6 M42 33v6a3 3 0 0 1-3 3h-6 M15 42H9a3 3 0 0 1-3-3v-6" />
    <path d="M15 14h18 M15 20h14 M15 33h18 M15 39h10" opacity=".75" />
    <path d="M10 27h28" strokeWidth="3.2" />
  </svg>;
}
