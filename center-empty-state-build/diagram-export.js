// Client-side exports of a generated diagram: the <svg> node (with the document's CSS carried inside, as the skill's export does) and a PNG.
const NS = 'http://www.w3.org/2000/svg';

export function diagramToSvg(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const svg = doc.querySelector('svg');
  if (!svg) throw new Error('El diagrama no contiene un <svg>.');
  const css = [...doc.querySelectorAll('style')].map(style => style.textContent).join('\n').replace(/@import[^;]*;/g, '');
  const clone = svg.cloneNode(true);
  clone.setAttribute('xmlns', NS);
  clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
  if (!clone.getAttribute('viewBox') && clone.getAttribute('width') && clone.getAttribute('height')) clone.setAttribute('viewBox', `0 0 ${parseFloat(clone.getAttribute('width'))} ${parseFloat(clone.getAttribute('height'))}`);
  const style = doc.createElementNS(NS, 'style');
  style.textContent = css;
  const title = clone.querySelector(':scope > title');
  if (title) title.after(style); else clone.prepend(style);
  return new XMLSerializer().serializeToString(clone);
}

export function svgSize(svgText) {
  const match = /viewBox="[\d.\-]+[ ,]+[\d.\-]+[ ,]+([\d.]+)[ ,]+([\d.]+)"/.exec(svgText);
  return match ? [Math.round(parseFloat(match[1])), Math.round(parseFloat(match[2]))] : [1200, 800];
}

export async function diagramToPng(html, scale = 2) {
  const svgText = diagramToSvg(html);
  const [width, height] = svgSize(svgText);
  const url = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const image = new Image();
    image.decoding = 'async';
    await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error('No se pudo dibujar el SVG.')); image.src = url; });
    const canvas = document.createElement('canvas');
    canvas.width = Math.min(8000, width * scale); canvas.height = Math.min(8000, height * scale);
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff'; context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('No se pudo crear el PNG.'))), 'image/png'));
  } finally { URL.revokeObjectURL(url); }
}

export function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = name;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
