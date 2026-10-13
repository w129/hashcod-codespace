// Page images: decode (EXIF orientation honoured by the browser), rotate, shrink to a sane size and optionally "scan-clean" them (grey + stretched contrast).
export const LIMITS = Object.freeze({ pages: 40, fileBytes: 25 * 1024 * 1024 });
export const QUALITY = Object.freeze({ high: { side: 3000, jpeg: 0.86 }, medium: { side: 2200, jpeg: 0.72 }, low: { side: 1600, jpeg: 0.55 } });
export const ACCEPT = /^image\/(?:png|jpe?g|webp|gif|bmp|avif)$/i;

function toBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('No se pudo preparar la imagen.'))), type, quality));
}

/** Grey + stretch between the 2nd and 98th brightness percentile: paper becomes white and ink dark, which Tesseract reads better. */
export function scanClean(ctx, w, h) {
  const img = ctx.getImageData(0, 0, w, h), d = img.data, hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) { const g = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 | 0; d[i] = d[i + 1] = d[i + 2] = g; hist[g]++; }
  const total = w * h; let acc = 0, lo = 0, hi = 255;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= total * 0.02) { lo = v; break; } }
  acc = 0; for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= total * 0.02) { hi = v; break; } }
  if (hi - lo >= 24) {
    const lut = new Uint8ClampedArray(256); for (let v = 0; v < 256; v++) lut[v] = Math.round(((v - lo) / (hi - lo)) * 255);
    for (let i = 0; i < d.length; i += 4) { const g = lut[d[i]]; d[i] = d[i + 1] = d[i + 2] = g; }
  }
  ctx.putImageData(img, 0, 0);
}

/** One page ready for recognition and for the PDF: upright pixels, a PNG for Tesseract and a JPEG for the document. */
export async function preparePage(blob, { rotation = 0, enhance = true, quality = 'medium' } = {}) {
  const q = QUALITY[quality] ?? QUALITY.medium;
  const bitmap = await createImageBitmap(blob);
  try {
    const turn = rotation % 180 !== 0, sw = turn ? bitmap.height : bitmap.width, sh = turn ? bitmap.width : bitmap.height;
    const k = Math.min(1, q.side / Math.max(sw, sh)), w = Math.max(1, Math.round(sw * k)), h = Math.max(1, Math.round(sh * k));
    const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);                    // transparent PNGs become white paper
    ctx.save(); ctx.translate(w / 2, h / 2); ctx.rotate((rotation * Math.PI) / 180);
    const dw = (turn ? h : w), dh = (turn ? w : h); ctx.drawImage(bitmap, -dw / 2, -dh / 2, dw, dh); ctx.restore();
    if (enhance) scanClean(ctx, w, h);
    const png = await toBlob(canvas, 'image/png'), jpeg = new Uint8Array(await (await toBlob(canvas, 'image/jpeg', q.jpeg)).arrayBuffer());
    canvas.width = canvas.height = 0;                                    // free the pixels
    return { png, jpeg, width: w, height: h };
  } finally { bitmap.close?.(); }
}
