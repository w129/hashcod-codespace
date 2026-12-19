// Imágenes de las notas: se comprimen en el navegador (WebP, lado mayor ≤ 1600 px) y viajan dentro de la página cifrada como
// data URL. El motor acepta png/jpeg/webp/gif en base64 de hasta 1,5 MB por imagen y 8 MB por página.
export const MAX_IMAGE_DATA = 1_500_000;
const ACCEPT = /^image\/(png|jpeg|webp|gif)$/;

export class ImageError extends Error {}

function load(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new ImageError('No se pudo leer la imagen.')); };
    img.src = url;
  });
}

const readAsDataUrl = (b: Blob): Promise<string> => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result));
  r.onerror = () => reject(new ImageError('No se pudo leer la imagen.'));
  r.readAsDataURL(b);
});

/** Devuelve un data URL que el motor acepta, o lanza ImageError con un mensaje para la persona. */
export async function compressImage(file: File): Promise<string> {
  if (!ACCEPT.test(file.type)) throw new ImageError('Formato no admitido: usa PNG, JPG, WebP o GIF.');
  if (file.size > 30 * 1024 * 1024) throw new ImageError('La imagen pesa más de 30 MB.');
  // Un GIF animado perdería la animación al pasar por el lienzo: se guarda tal cual si cabe.
  if (file.type === 'image/gif') {
    const data = await readAsDataUrl(file);
    if (data.length <= MAX_IMAGE_DATA) return data;
    throw new ImageError('El GIF es demasiado grande (máximo 1,1 MB).');
  }
  const img = await load(file);
  for (const [side, quality] of [[1600, 0.84], [1600, 0.72], [1280, 0.7], [1024, 0.66], [800, 0.6]] as const) {
    const scale = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) break;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    let data = canvas.toDataURL('image/webp', quality);
    if (!data.startsWith('data:image/webp')) data = canvas.toDataURL('image/jpeg', quality); // Safari antiguo sin WebP
    if (data.length <= MAX_IMAGE_DATA) return data;
  }
  throw new ImageError('La imagen no cabe ni comprimida. Prueba con una más pequeña.');
}

// ---------------------------------------------------------------- archivos y audio adjuntos

/** Archivos y audio también viajan dentro de la nota como data URL; el motor acepta hasta 4 000 000 caracteres (~3 MB). */
export const MAX_ATTACH_DATA = 4_000_000;
export const MAX_ATTACH_BYTES = Math.floor((MAX_ATTACH_DATA - 120) / 4) * 3;

const AUDIO_TYPES: Readonly<Record<string, string>> = {
  'audio/mpeg': 'audio/mpeg', 'audio/mp3': 'audio/mpeg', 'audio/mp4': 'audio/mp4', 'audio/x-m4a': 'audio/x-m4a', 'audio/m4a': 'audio/x-m4a',
  'audio/aac': 'audio/aac', 'audio/ogg': 'audio/ogg', 'audio/wav': 'audio/wav', 'audio/x-wav': 'audio/x-wav', 'audio/wave': 'audio/wav',
  'audio/webm': 'audio/webm', 'audio/flac': 'audio/flac',
};

/** Tipo MIME que el motor acepta para un archivo: sin parámetros y con caracteres seguros; si no, binario genérico. */
export function attachmentType(type: string): string {
  const t = type.split(';')[0].trim().toLowerCase();
  return /^[a-z0-9][a-z0-9.+-]{0,40}\/[a-z0-9][a-z0-9.+-]{0,80}$/.test(t) ? t : 'application/octet-stream';
}

/** Lee un archivo (o un audio) como data URL aceptable para el motor, o lanza ImageError con un mensaje para la persona. */
export async function readAttachment(file: File, kind: 'file' | 'audio'): Promise<string> {
  const type = kind === 'audio' ? AUDIO_TYPES[file.type.toLowerCase()] : attachmentType(file.type);
  if (!type) throw new ImageError('Formato de audio no admitido: usa MP3, M4A, AAC, OGG, WAV, WebM o FLAC.');
  if (file.size > MAX_ATTACH_BYTES) throw new ImageError(`El ${kind === 'audio' ? 'audio' : 'archivo'} pesa más de 3 MB, el máximo dentro de una nota.`);
  const data = `data:${type};base64,${toBase64(new Uint8Array(await file.arrayBuffer()))}`;
  if (data.length > MAX_ATTACH_DATA) throw new ImageError('No se pudo preparar el archivo.');
  return data;
}

/** Base64 por trozos (sin FileReader): el mismo resultado en el navegador y en `bun test`. */
function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Convierte un data URL en Blob (para descargarlo o reproducirlo desde blob:, lo que permite el CSP). */
export function dataUrlToBlob(url: string, forceType?: string): Blob | null {
  const m = /^data:([^;,]+);base64,(.*)$/.exec(url);
  if (!m) return null;
  try {
    const bin = atob(m[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: forceType ?? m[1] });
  } catch {
    return null;
  }
}

/** Bytes que ocupa el contenido de un data URL en base64. */
export function dataUrlBytes(url: string): number {
  const i = url.indexOf(',');
  if (i < 0) return 0;
  const b64 = url.length - i - 1;
  return Math.max(0, Math.floor(b64 / 4) * 3 - (url.endsWith('==') ? 2 : url.endsWith('=') ? 1 : 0));
}

// ---------------------------------------------------------------- icono subido (pestaña «Subir» del selector)

/** El motor guarda el icono subido dentro de la página y en el índice de páginas: hasta 16 000 caracteres de data URL. */
export const MAX_ICON_DATA = 16000;

/** Reduce una imagen a un icono cuadrado de 160 px (recorte centrado, WebP) que el motor acepta. */
export async function compressIcon(file: File): Promise<string> {
  if (!ACCEPT.test(file.type)) throw new ImageError('Formato no admitido: usa PNG, JPG, WebP o GIF.');
  if (file.size > 10 * 1024 * 1024) throw new ImageError('La imagen pesa más de 10 MB.');
  const img = await load(file);
  const side = Math.min(img.naturalWidth, img.naturalHeight);
  if (!side) throw new ImageError('No se pudo leer la imagen.');
  for (const [size, quality] of [[160, 0.85], [128, 0.8], [96, 0.75], [64, 0.7]] as const) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) break;
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
    let data = canvas.toDataURL('image/webp', quality);
    if (!data.startsWith('data:image/webp')) data = canvas.toDataURL('image/png');
    if (data.length <= MAX_ICON_DATA) return data;
  }
  throw new ImageError('La imagen no cabe como icono ni reducida. Prueba con otra más simple.');
}
