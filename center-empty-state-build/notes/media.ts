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
