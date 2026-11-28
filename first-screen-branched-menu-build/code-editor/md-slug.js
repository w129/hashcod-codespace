// Ancla de un título de Markdown al estilo de GitHub: minúsculas, sin signos (las letras con acento y la ñ se quedan), espacios → «-».
// La comparten el índice que inserta el editor (markdown-kit.js) y la vista previa (tools.js), para que los enlaces del índice lleguen.
export function slugify(text) {
  return String(text).trim().toLowerCase()
    .replace(/<[^>]*>/g, '')
    .replace(/[`*_~=[\]()]/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s/g, '-');
}

/** Lleva la cuenta de anclas repetidas: «uso», «uso-1», «uso-2». */
export function slugger() {
  const seen = new Map();
  return text => {
    const base = slugify(text) || 'seccion';
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    return n ? `${base}-${n}` : base;
  };
}
