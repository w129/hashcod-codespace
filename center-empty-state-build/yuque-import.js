import { parseDocument } from 'yaml';

const MAX_DOCUMENT = 1024 * 1024;
const MAX_BATCH = 16 * MAX_DOCUMENT;
const MAX_HEADER = 16 * 1024;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function invalid(message) { throw new Error(message); }

function filePath(file) {
  const path = file.webkitRelativePath || file.name;
  if (typeof path !== 'string' || !path || path.length > 512 || /[\u0000-\u001f\u007f\\]/.test(path) || path.startsWith('/') || /^[a-z]:/i.test(path) || path.split('/').some(part => !part || part === '.' || part === '..')) {
    invalid('La carpeta contiene una ruta de archivo no válida.');
  }
  return path;
}

function metadata(content, path, warnings) {
  const text = content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;
  if (!/^---\r?\n/.test(text)) return {};
  const close = /^---\s*$/m.exec(text.slice(text.indexOf('\n') + 1));
  if (!close) invalid(`Falta cerrar la cabecera YAML de «${path}».`);
  const start = text.indexOf('\n') + 1;
  const header = text.slice(start, start + close.index);
  if (new TextEncoder().encode(header).length > MAX_HEADER) invalid(`La cabecera YAML de «${path}» supera 16 KB.`);
  let value;
  try {
    const document = parseDocument(header, { uniqueKeys: true, schema: 'core' });
    if (document.errors.length || document.warnings.length) throw new Error('YAML');
    value = document.toJS({ maxAliasCount: 0 });
  } catch { invalid(`La cabecera YAML de «${path}» no es válida o utiliza alias.`); }
  if (!value || Array.isArray(value) || typeof value !== 'object') invalid(`La cabecera YAML de «${path}» debe ser un mapa.`);
  for (const key of ['title', 'url']) {
    if (Object.hasOwn(value, key) && typeof value[key] !== 'string') invalid(`El campo ${key} de «${path}» debe ser texto.`);
  }
  let sourceUrl = '';
  if (value.url) {
    try {
      const url = new URL(value.url);
      if (url.protocol !== 'https:' || !['yuque.com', 'www.yuque.com'].includes(url.hostname) || url.username || url.password || url.port) throw new Error('URL');
      sourceUrl = url.href;
    } catch { warnings.push(`«${path}»: el enlace de origen no es una URL HTTPS de Yuque y no se mostrará como enlace.`); }
  }
  return { title: value.title, sourceUrl };
}

// Reads the title/url front matter emitted by yuque-exporter 1.0.1; no API or network access.
export async function prepareYuqueImport(files) {
  if (!files || !Number.isInteger(files.length) || files.length > 5000) invalid('Elige una carpeta con un máximo de 5000 archivos.');
  const selected = [], paths = new Set();
  let skipped = 0, total = 0;
  for (const file of Array.from(files)) {
    const path = filePath(file), parts = path.split('/');
    if (parts.some(part => part.startsWith('.') || part.toLowerCase() === 'assets') || !/\.(md|markdown)$/i.test(path)) { skipped++; continue; }
    if (paths.has(path)) invalid('La selección contiene rutas Markdown duplicadas.');
    paths.add(path);
    if (!Number.isSafeInteger(file.size) || file.size < 0 || file.size > MAX_DOCUMENT) invalid(`«${path}» supera el límite de 1 MB por documento.`);
    total += file.size;
    if (total > MAX_BATCH) invalid('La importación admite hasta 16 MB de Markdown por lote.');
    selected.push({ file, path });
    if (selected.length > 200) invalid('La importación admite hasta 200 documentos por lote.');
  }
  if (!selected.length) invalid('No se encontraron documentos .md o .markdown en la carpeta.');
  selected.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const documents = [], warnings = [];
  let actualTotal = 0;
  for (const { file, path } of selected) {
    let content;
    try {
      const buffer = await file.arrayBuffer();
      actualTotal += buffer.byteLength;
      if (buffer.byteLength > MAX_DOCUMENT || actualTotal > MAX_BATCH) invalid('El tamaño leído supera el límite permitido.');
      content = decoder.decode(buffer);
    } catch { invalid(`No se pudo leer «${path}» como Markdown UTF-8 de hasta 1 MB.`); }
    if (content.includes('\0')) invalid(`«${path}» contiene caracteres nulos y no es un documento válido.`);
    const meta = metadata(content, path, warnings);
    if (meta.title && /[\u0000-\u001f\u007f]/.test(meta.title.replace(/[\r\n\t]/g, ' '))) invalid(`El título de «${path}» contiene caracteres no válidos.`);
    const fallback = path.split('/').pop().replace(/\.(md|markdown)$/i, '');
    const title = (meta.title?.trim().replace(/\s+/g, ' ') || fallback).slice(0, 120);
    actualTotal += new TextEncoder().encode(title).length;
    if (actualTotal > MAX_BATCH) invalid('La importación admite hasta 16 MB de Markdown y títulos por lote.');
    documents.push({ path, title, content, sourceUrl: meta.sourceUrl || '' });
  }
  return { documents, skipped, warnings };
}
