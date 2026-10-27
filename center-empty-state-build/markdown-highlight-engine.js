import { MarkdownPrism } from './markdown-highlight-prism.js';
import RainbowPrism from './highlighting/rainbow-core.js';
import { patterns, inheritenceMap } from './highlighting/rainbow-registry.js';
import './highlighting/rainbow-generic.js';
import './highlighting/rainbow-d.js';
import './highlighting/rainbow-scheme.js';
import './highlighting/rainbow-smalltalk.js';
import { normalizeHighlightLanguage } from './markdown-highlight-languages.js';
export { HIGHLIGHT_LANGUAGES } from './markdown-highlight-languages.js';

export const MAX_HIGHLIGHT_BYTES = 1024 * 1024;
export const MAX_HIGHLIGHT_SEGMENTS = 12000;
const rainbowLanguages = new Set(['d', 'scheme', 'smalltalk']);
const classes = values => [...new Set(values)].filter(value => typeof value === 'string' && /^[a-z][a-z0-9-]{0,39}$/i.test(value)).slice(-8);
function plain(text, truncated = false) { return { engine: 'plain', segments: [{ text, types: [] }], truncated }; }
function collector(text) {
  const segments = []; let offset = 0, truncated = false;
  return {
    append(value, types) {
      if (!value || truncated) return !truncated;
      if (segments.length >= MAX_HIGHLIGHT_SEGMENTS - 1) { truncated = true; return false; }
      types = classes(types);
      const previous = segments[segments.length - 1];
      if (previous && previous.types.join(' ') === types.join(' ')) previous.text += value;
      else segments.push({ text: value, types });
      offset += value.length;
      return true;
    },
    finish(engine) {
      if (offset < text.length) segments.push({ text: text.slice(offset), types: [] });
      if (!segments.length) segments.push({ text: '', types: [] });
      if (segments.map(item => item.text).join('') !== text) return plain(text);
      return { engine, segments, truncated };
    },
  };
}

function prismSegments(text, grammar) {
  const output = collector(text), tokens = MarkdownPrism.tokenize(text, grammar);
  function visit(value, types = [], depth = 0) {
    if (depth > 64) return false;
    if (typeof value === 'string') return output.append(value, types);
    if (Array.isArray(value)) { for (const part of value) if (!visit(part, types, depth + 1)) return false; return true; }
    return value && visit(value.content, [...types, value.type, ...[].concat(value.alias || [])], depth + 1);
  }
  visit(tokens); return output.finish('prism');
}

function decode(value) { return value.replace(/&(amp|lt|gt|quot|#39);/g, (_, entity) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[entity]); }
function rainbowSegments(text, language) {
  // Escape ampersands before the original engine so literal entities round-trip unchanged.
  const html = new RainbowPrism({ patterns, inheritenceMap, aliases: {}, globalClass: '' }).refract(text.replace(/&/g, '&amp;'), language);
  if (html.length > 8 * MAX_HIGHLIGHT_BYTES) return plain(text, true);
  const output = collector(text), stack = [];
  let cursor = 0;
  while (cursor < html.length) {
    const next = html.indexOf('<', cursor), end = next < 0 ? html.length : next;
    if (!output.append(decode(html.slice(cursor, end)), stack.flat())) break;
    if (next < 0) break;
    const tagEnd = html.indexOf('>', next);
    if (tagEnd < 0) return plain(text);
    const tag = html.slice(next, tagEnd + 1);
    if (tag === '</span>') { if (!stack.length) return plain(text); stack.pop(); }
    else {
      const match = /^<span class="([a-z0-9 -]+)">$/.exec(tag);
      if (!match || stack.length >= 64) return plain(text);
      stack.push(classes(match[1].split(/\s+/)));
    }
    cursor = tagEnd + 1;
  }
  return output.finish('rainbow');
}

function manualMarks(text, result) {
  const ranges = [], code = [];
  let offset = 0;
  for (const part of result.segments) {
    if (part.types.some(type => ['code', 'code-snippet', 'code-block', 'code-language'].includes(type))) code.push({ start: offset, end: offset + part.text.length });
    offset += part.text.length;
  }
  const expression = /==((?:(?!==)[^\r\n])+)==/g;
  let match, codeIndex = 0, bounded = false;
  while ((match = expression.exec(text))) {
    if (ranges.length >= 2000) { bounded = true; break; }
    if (!match[1].trim()) continue;
    while (code[codeIndex]?.end <= match.index) codeIndex++;
    if (code[codeIndex] && code[codeIndex].start < match.index + match[0].length) continue;
    ranges.push({ start: match.index, end: match.index + match[0].length });
  }
  if (!ranges.length) return { ...result, truncated: result.truncated || bounded };
  const output = collector(text);
  let rangeIndex = 0; offset = 0;
  for (const part of result.segments) {
    const end = offset + part.text.length;
    let position = offset;
    while (position < end) {
      while (ranges[rangeIndex]?.end <= position) rangeIndex++;
      const range = ranges[rangeIndex];
      const marked = range && range.start <= position;
      const next = Math.min(end, range ? marked ? range.end : range.start : end);
      if (!output.append(text.slice(position, next), marked ? [...part.types, 'marked'] : part.types)) break;
      position = next;
    }
    offset = end;
  }
  const highlighted = output.finish(result.engine);
  return { ...highlighted, truncated: highlighted.truncated || result.truncated || bounded };
}

// Call in a Worker: upstream regular-expression engines are never run on the editor's main thread.
export function tokenizeMarkdownSource(text, language = 'markdown') {
  if (typeof text !== 'string' || text.length > MAX_HIGHLIGHT_BYTES || new TextEncoder().encode(text).length > MAX_HIGHLIGHT_BYTES) throw new Error('El resaltado admite hasta 1 MiB de texto.');
  language = normalizeHighlightLanguage(language);
  if (language === 'plain') return manualMarks(text, plain(text));
  try {
    if (rainbowLanguages.has(language)) return rainbowSegments(text, language);
    const grammar = MarkdownPrism.languages[language];
    const result = grammar ? prismSegments(text, grammar) : plain(text);
    return language === 'markdown' ? manualMarks(text, result) : result;
  } catch { return plain(text, true); }
}
