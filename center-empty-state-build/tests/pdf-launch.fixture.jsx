import React from 'react';
import { createRoot } from 'react-dom/client';
import StirlingRing from '../StirlingRing';
import { pdfLaunchSlug, pdfLaunchUrl } from '../PdfLaunchPanel';

if (pdfLaunchSlug('A.pdf') !== 'pdf-a' || pdfLaunchSlug('Información 2026.pdf') !== 'informacion-2026') throw new Error('slug');
if (pdfLaunchUrl({url:'https://example.org/d/abc/file.pdf'}) !== '') throw new Error('URL validation');
window.savedLocally = [];
createRoot(document.getElementById('root')).render(<StirlingRing onPublish={async file => { window.savedLocally.push({ name: file.name, size: file.size }); return true; }}><div>Files</div></StirlingRing>);
