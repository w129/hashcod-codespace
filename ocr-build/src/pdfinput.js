import './pdf-polyfill.js';
import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist/build/pdf.mjs';

// Existing PDFs (scans, photos saved as PDF, any document): each page is drawn to an image in the browser with pdf.js (Apache-2.0) and then recognised like a photo.
// pdf.js, its worker, fonts and character maps are static files of this app (no CDN); the PDF never leaves the browser.
const BASE = typeof __OCR_PDFJS__ === 'string' ? __OCR_PDFJS__ : '/apps/ocr/assets/pdfjs/';
const url = path => new URL(BASE + path, location.href).href;
GlobalWorkerOptions.workerSrc = url('worker.js');
export const PDF_MAX_BYTES = 60 * 1024 * 1024;
export const isPdf = file => /^application\/pdf$/i.test(file.type || '') || /\.pdf$/i.test(file.name || '');

function toBlob(canvas) { return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('No se pudo dibujar la página.'))), 'image/png')); }

/**
 * Renders up to `limit` pages of a PDF file to PNG files. `onPage(done, total)` reports progress.
 * Resolves { files, total } where `total` is the number of pages the PDF has. Rejects with a message fit for the user.
 */
export async function pdfToImages(file, { limit = 40, maxSide = 2200, onPage = () => {} } = {}) {
  if (file.size > PDF_MAX_BYTES) throw new Error(`«${file.name}» pesa más de ${Math.round(PDF_MAX_BYTES / 1048576)} MB.`);
  const data = new Uint8Array(await file.arrayBuffer());
  const task = getDocument({ data, isEvalSupported: false, enableXfa: false, cMapUrl: url('cmaps/'), cMapPacked: true, standardFontDataUrl: url('standard_fonts/'), wasmUrl: url('wasm/') });
  let doc;
  try { doc = await task.promise; } catch (error) {
    if (error?.name === 'PasswordException') throw new Error(`«${file.name}» está protegido con contraseña. Quítala y vuelve a subirlo.`);
    throw new Error(`«${file.name}» no se pudo leer como PDF (${error?.message || error?.name || 'error desconocido'}).`);
  }
  try {
    const total = doc.numPages, count = Math.min(total, limit), files = [], stem = file.name.replace(/\.pdf$/i, '') || 'documento';
    for (let i = 1; i <= count; i++) {
      const page = await doc.getPage(i), base = page.getViewport({ scale: 1 });
      const scale = Math.min(4, maxSide / Math.max(base.width, base.height)), viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(viewport.width)); canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      files.push(new File([await toBlob(canvas)], `${stem} · pág. ${i}.png`, { type: 'image/png' }));
      canvas.width = canvas.height = 0; page.cleanup();
      onPage(i, count);
    }
    return { files, total };
  } finally { try { await task.destroy(); } catch { /* already closed */ } }
}
