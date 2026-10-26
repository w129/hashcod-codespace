export const VECTOR_DIMENSIONS = 256;
export const MAX_MARKDOWN_BYTES = 1024 * 1024;
export const MAX_TITLE_LENGTH = 120;

// shortcut: hashed lexical features express shared words, not semantic meaning; use local embeddings for semantic search.
export function markdownVector(text) {
  const vector = Array(VECTOR_DIMENSIONS).fill(0);
  const words = String(text).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const counts = new Map();
  for (const raw of words) {
    const word = raw.slice(0, 64);
    counts.set(word, (counts.get(word) || 0) + 1);
  }
  const add = (feature, weight) => {
    let hash = 2166136261;
    for (let i = 0; i < feature.length; i++) hash = Math.imul(hash ^ feature.charCodeAt(i), 16777619) >>> 0;
    vector[hash % VECTOR_DIMENSIONS] += (hash & 0x80000000 ? -1 : 1) * weight;
  };
  for (const [word, count] of counts) {
    const weight = 1 + Math.log(count);
    add(`w:${word}`, weight * 2);
    if (word.length > 3) {
      for (let i = 0; i < word.length - 2; i++) add(`c:${word.slice(i, i + 3)}`, weight / Math.sqrt(word.length));
    }
  }
  const norm = Math.hypot(...vector);
  return norm ? vector.map(value => value / norm) : null;
}

export function utf8Bytes(text) {
  return new TextEncoder().encode(text).byteLength;
}
