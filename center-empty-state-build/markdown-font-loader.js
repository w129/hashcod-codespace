const loaded = new Map();
const pending = new Map();
let latestRequestedId = null;
export const DEFAULT_MARKDOWN_FONT = 'Inter, ui-sans-serif, system-ui, sans-serif';
export const MARKDOWN_SCALES = ['sm', 'base', 'lg', 'xl', '2xl'];
export const MARKDOWN_FONT_SIZES = { sm: 14, base: 16, lg: 18, xl: 20, '2xl': 24 };

export async function loadMarkdownFont(font) {
  if (!font || !/^[a-z0-9-]+$/.test(font.id) || font.url !== `/components/markdown/fonts/${font.id}.woff2`) throw new Error('La tipografía no es válida.');
  if (!globalThis.FontFace || !document.fonts) throw new Error('Este navegador no permite cargar esta tipografía.');
  latestRequestedId = font.id;
  const cached = loaded.get(font.id);
  if (cached) { loaded.delete(font.id); loaded.set(font.id, cached); return cached.family; }
  if (pending.has(font.id)) return pending.get(font.id);
  const request = install(font);
  pending.set(font.id, request);
  try { return await request; } finally { pending.delete(font.id); }
}

async function install(font) {
  const alias = `HashcodMarkdown-${font.id}`;
  const version = /^[a-f0-9]{64}$/.test(font.sha256 || '') ? `?v=${font.sha256.slice(0, 12)}` : '';
  const face = new FontFace(alias, `url("${font.url}${version}")`, { style: 'normal', weight: String(font.weight), display: 'swap' });
  let timer;
  try { await Promise.race([face.load(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('La fuente tardó demasiado.')), 15000); })]); }
  finally { clearTimeout(timer); }
  document.fonts.add(face);
  const family = `"${alias}", ${DEFAULT_MARKDOWN_FONT}`;
  loaded.set(font.id, { face, family });
  while (loaded.size > 6) { const first = [...loaded.keys()].find(id => id !== latestRequestedId); document.fonts.delete(loaded.get(first).face); loaded.delete(first); }
  return family;
}

export function readMarkdownAppearance(storage, ownerId, ids) {
  const defaults = { ownerId, fontId: 'default', scale: 'base' };
  if (!/^[0-9a-f-]{36}$/i.test(ownerId || '')) return defaults;
  try {
    const value = JSON.parse(storage.getItem(`hashcod-markdown-appearance-v1-${ownerId}`));
    return { ownerId, fontId: value?.fontId === 'default' || ids.has(value?.fontId) ? value.fontId : 'default', scale: MARKDOWN_SCALES.includes(value?.scale) ? value.scale : 'base' };
  } catch { return defaults; }
}
