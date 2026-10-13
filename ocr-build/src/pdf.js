import { PDFDocument, PDFString } from 'pdf-lib';

// A searchable PDF: each page is the scanned picture (JPEG) with an invisible, selectable text layer over every recognised word.
// The text layer is Unicode (any script Tesseract reads: Latin, Greek, Cyrillic, Chinese, Japanese, Korean, Arabic…): like Tesseract's own PDF writer it uses a
// glyph-less font (invisible text, 3 Tr) whose CIDs are the UTF-16 code units, with an identity ToUnicode map, so search, copy and text extraction give the real characters.
// GlyphLessFont: the tiny glyph-less TrueType program used by Tesseract's PDF renderer (Apache-2.0, https://github.com/tesseract-ocr/tesseract).
export const PAGE_SIZES = Object.freeze({ fit: null, a4: [595.28, 841.89], letter: [612, 792] });
const GLYPHLESS = 'AAEAAAAKAIAAAwAgT1MvMlbeyJQAAAEoAAAAYGNtYXAACgA0AAABkAAAAB5nbHlmFSJBJAAAAbgAAAAYaGVhZAt48WUAAACsAAAANmhoZWEMAgQCAAAA5AAAACRobXR4BAAAAAAAAYgAAAAIbG9jYQAMAAAAAAGwAAAABm1heHAABAAFAAABCAAAACBuYW1l8usW2gAAAdAAAABLcG9zdAABAAEAAAIcAAAAIAABAAAAAQAAsJRxEF8PPPUEBwgAAAAAAM+a/G4AAAAA1MOn8gAAAAAEAAgAAAAAEAACAAAAAAAAAAEAAAgA//8AAAQAAAAAAAQAAAEAAAAAAAAAAAAAAAAAAAACAAEAAAACAAQAAQAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAwAAAZAABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUAAQABAAAAAAAAAAAAAAAAAAAAAAAAAAAAR09PRwBAAAAAAAAB//8AAAABAAGAAAAAAAAAAAAAAAAAAAABAAAAAAAABAAAAAAAAAIAAQAAAAAAFAADAAAAAAAUAAYACgAAAAAAAAAAAAAAAAAMAAAAAQAAAAAEAAgAAAMAADEhESEEAPwACAAAAAADACoAAAADAAAABQAWAAAAAQAAAAAABQALABYAAwABBAkABQAWAAAAVgBlAHIAcwBpAG8AbgAgADEALgAwVmVyc2lvbiAxLjAAAAEAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAA=';
const bytesOf = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
const TO_UNICODE = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo\n<< /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n1 beginbfrange\n<0000> <FFFF> <0000>\nendbfrange\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n';

function glyphlessFont(pdf) {
  const ctx = pdf.context, program = bytesOf(GLYPHLESS), map = new Uint8Array(131072);
  for (let i = 1; i < map.length; i += 2) map[i] = 1;                                    // every CID uses glyph 1 (empty)
  const fontFile = ctx.register(ctx.flateStream(program, { Length1: program.length }));
  const toUnicode = ctx.register(ctx.flateStream(new TextEncoder().encode(TO_UNICODE)));
  const cidToGid = ctx.register(ctx.flateStream(map));
  const descriptor = ctx.register(ctx.obj({ Type: 'FontDescriptor', FontName: 'GlyphLessFont', Flags: 5, FontBBox: [0, 0, 500, 1000], ItalicAngle: 0, Ascent: 1000, Descent: -1, CapHeight: 1000, StemV: 80, FontFile2: fontFile }));
  const cid = ctx.register(ctx.obj({ Type: 'Font', Subtype: 'CIDFontType2', BaseFont: 'GlyphLessFont', CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 }, FontDescriptor: descriptor, CIDToGIDMap: cidToGid, DW: 500 }));
  return ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: 'GlyphLessFont', Encoding: 'Identity-H', DescendantFonts: [cid], ToUnicode: toUnicode }));
}
const n = v => (Math.round(v * 1000) / 1000).toString();
function hex(text) { let s = ''; for (let i = 0; i < text.length; i++) s += text.charCodeAt(i).toString(16).padStart(4, '0'); return s; }
const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
/** PDF text is stored in visual order, and extractors (pdftotext, PDF viewers) put right-to-left runs back into reading order: so a right-to-left word is written reversed, keeping digits and Latin runs as they are. */
export function visualOrder(text) {
  if (!RTL.test(text)) return text;
  return Array.from(text).reverse().join('').replace(/[0-9A-Za-z\u00C0-\u024F]+/g, run => Array.from(run).reverse().join(''));
}
const clean = text => text.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();

/**
 * pages: [{ jpeg: Uint8Array, width, height, words: [{ text, x0, y0, x1, y1 }] }]  (pixels, origin top-left)
 * size: 'fit' (150 dpi) | 'a4' | 'letter' (the picture is fitted and centred; landscape when the picture is wider than tall)
 */
export async function buildPdf(pages, { size = 'fit', title = 'Documento escaneado' } = {}) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title); pdf.setCreator('Hashcod · Escáner OCR (Tesseract)'); pdf.setProducer('Hashcod · pdf-lib');
  const fontRef = glyphlessFont(pdf);
  for (const p of pages) {
    const image = await pdf.embedJpg(p.jpeg);
    let pw, ph;
    if (PAGE_SIZES[size]) { const [a, b] = PAGE_SIZES[size]; [pw, ph] = p.width > p.height ? [b, a] : [a, b]; } else { pw = p.width * 72 / 150; ph = p.height * 72 / 150; }
    const k = Math.min(pw / p.width, ph / p.height), dw = p.width * k, dh = p.height * k, ox = (pw - dw) / 2, oy = (ph - dh) / 2;
    const page = pdf.addPage([pw, ph]);
    page.drawImage(image, { x: ox, y: oy, width: dw, height: dh });
    const fontName = page.node.newFontDictionary('GL', fontRef).toString();
    let ops = 'BT\n3 Tr\n';
    for (const w of p.words ?? []) {
      const text = clean(w.text); if (!text) continue;
      const boxW = (w.x1 - w.x0) * k, boxH = (w.y1 - w.y0) * k; if (!(boxW > 0 && boxH > 0)) continue;
      const fontSize = Math.max(2, Math.min(boxH * 0.92, 300)), glyphs = text.length + 1;                    // the word and the space that follows it
      const scale = Math.max(5, Math.min(1000, (boxW / (glyphs * 0.5 * fontSize)) * 100));                // DW is 500: stretch the word to its box
      ops += `${fontName} ${n(fontSize)} Tf ${n(scale)} Tz 1 0 0 1 ${n(ox + w.x0 * k)} ${n(oy + dh - w.y1 * k + boxH * 0.2)} Tm [<${hex(visualOrder(text) + ' ')}>] TJ\n`;
    }
    ops += 'ET\n';
    page.node.addContentStream(pdf.context.register(pdf.context.flateStream(ops)));
  }
  return pdf.save({ useObjectStreams: true });
}
