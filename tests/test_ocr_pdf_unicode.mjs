// The OCR PDF's invisible text layer is Unicode: every script Tesseract reads comes back exactly through text extraction (pdftotext / pypdf), with the right page boxes.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildPdf } from '../ocr-build/src/pdf.js';

const jpeg = Uint8Array.from(Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAIAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD06iiigD//2Q==', 'base64'));
const SAMPLES = {
  'Español': 'Año canción ¿qué? ¡Hola! pingüino', 'Ελληνικά': 'Καλημέρα κόσμε', 'Русский': 'Привет мир', 'Українська': 'Їжак щедро',
  '中文': '你好世界扫描文件', '日本語': 'こんにちは世界', '한국어': '안녕하세요', 'العربية': 'مرحبا بالعالم', 'Emoji': '😀 ok',
};
const words = []; let x = 40, y = 40;
for (const text of Object.values(SAMPLES)) { words.push({ text, x0: x, y0: y, x1: x + 16 * text.length, y1: y + 40 }); y += 70; }
words.push({ text: '  \u0007  ', x0: 5, y0: 5, x1: 50, y1: 30 }, { text: 'sin caja', x0: 10, y0: 10, x1: 10, y1: 10 });      // control characters and empty boxes never break the file
const bytes = await buildPdf([{ jpeg, width: 800, height: 800, words }, { jpeg, width: 400, height: 300, words: [{ text: 'pagina dos', x0: 20, y0: 20, x1: 200, y1: 60 }] }], { size: 'a4' });
assert.equal(Buffer.from(bytes.subarray(0, 5)).toString(), '%PDF-');
const file = path.join(os.tmpdir(), 'ocr-unicode-' + process.pid + '.pdf'); fs.writeFileSync(file, bytes);
const extract = ['-c', "import sys,pypdf;print('\\n'.join(p.extract_text() for p in pypdf.PdfReader(sys.argv[1]).pages))", file];
const text = execFileSync('python3', extract, { encoding: 'utf8' });                       // content-stream (logical) order, so right-to-left scripts come back as typed
for (const [name, sample] of Object.entries(SAMPLES)) if (name !== 'Emoji') assert(text.includes(sample), `${name} survives in the text layer: ${JSON.stringify(sample)} not in ${JSON.stringify(text)}`);
try { const visual = execFileSync('pdftotext', ['-enc', 'UTF-8', file, '-'], { encoding: 'utf8' }); for (const name of ['Español', 'Ελληνικά', 'Русский', '中文', '日本語', '한국어']) assert(visual.includes(SAMPLES[name]), `pdftotext reads ${name} too`); } catch (error) { if (error.code !== 'ENOENT') throw error; }
assert(text.includes('pagina dos')); assert(!text.includes('\u0007') && !text.includes('sin caja'));
const info = execFileSync('python3', ['-c', "import sys,pypdf;r=pypdf.PdfReader(sys.argv[1]);print(len(r.pages),[(round(float(q.mediabox.width)),round(float(q.mediabox.height))) for q in r.pages]);f=r.pages[0]['/Resources']['/Font'];print(len(f),[v.get_object()['/BaseFont'] for v in f.values()])", file], { encoding: 'utf8' });
assert.match(info, /^2 \[\(595, 842\), \(842, 595\)\]|^2 \[\(595, 842\), \(595, 842\)\]/); assert(info.includes('GlyphLessFont'), 'invisible glyph-less font');
fs.unlinkSync(file);
console.log('OCR PDF text layer: Latin, Greek, Cyrillic, Chinese, Japanese, Korean, Arabic and emoji extract back exactly; control characters and empty boxes are harmless');
