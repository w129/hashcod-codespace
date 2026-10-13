import { PDFDocument, StandardFonts } from 'pdf-lib';

// A searchable PDF: each page is the scanned picture (JPEG) with an invisible, selectable text layer placed over every recognised word.
export const PAGE_SIZES = Object.freeze({ fit: null, a4: [595.28, 841.89], letter: [612, 792] });
const WIN_ANSI = /[^ -~ -ÿ€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/g;
const safe = text => text.replace(WIN_ANSI, '').replace(/\s+/g, ' ');

/**
 * pages: [{ jpeg: Uint8Array, width, height, words: [{ text, x0, y0, x1, y1 }] }]  (pixels, origin top-left)
 * size: 'fit' (150 dpi) | 'a4' | 'letter' (the picture is fitted and centred; landscape when the picture is wider than tall)
 */
export async function buildPdf(pages, { size = 'fit', title = 'Documento escaneado' } = {}) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title); pdf.setCreator('Hashcod · Escáner OCR (Tesseract)'); pdf.setProducer('Hashcod · pdf-lib');
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const p of pages) {
    const image = await pdf.embedJpg(p.jpeg);
    let pw, ph;
    if (PAGE_SIZES[size]) { const [a, b] = PAGE_SIZES[size]; [pw, ph] = p.width > p.height ? [b, a] : [a, b]; } else { pw = p.width * 72 / 150; ph = p.height * 72 / 150; }
    const k = Math.min(pw / p.width, ph / p.height), dw = p.width * k, dh = p.height * k, ox = (pw - dw) / 2, oy = (ph - dh) / 2;
    const page = pdf.addPage([pw, ph]);
    page.drawImage(image, { x: ox, y: oy, width: dw, height: dh });
    for (const w of p.words ?? []) {
      const text = safe(w.text); if (!text.trim()) continue;
      const boxW = (w.x1 - w.x0) * k, boxH = (w.y1 - w.y0) * k; if (boxW <= 0 || boxH <= 0) continue;
      let fontSize = Math.max(2, Math.min(boxH * 0.92, 200));
      const natural = font.widthOfTextAtSize(text, fontSize);
      if (natural > boxW && natural > 0) fontSize = Math.max(1.5, fontSize * (boxW / natural));          // keep each word inside its box
      page.drawText(text, { x: ox + w.x0 * k, y: oy + dh - w.y1 * k + boxH * 0.2, size: fontSize, font, opacity: 0 });
    }
  }
  return pdf.save({ useObjectStreams: true });
}
