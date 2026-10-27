import { renderMathMarkup, MAX_FORMULA_BYTES } from './math-safe.js';

/* Adapted from WIRIS html-integrations packages/devkit/src/mathml.js (MIT).
 * Original addAnnotation/removeSemantics/isEmpty algorithms are scoped below;
 * see math-licenses/WIRIS-LICENSE and UPSTREAM.md. No service provider is used.
 */
export function wirisIsEmpty(mathml) {
  const firstCloseTagIndex = mathml.indexOf('>');
  const firstCloseTagInlineIndex = mathml.indexOf('/>');
  let empty = false;
  if (firstCloseTagInlineIndex !== -1 && firstCloseTagInlineIndex === firstCloseTagIndex - 1) empty = true;
  if (!empty) { const end = /<\/(.+:)?math>/.exec(mathml); if (end) empty = firstCloseTagIndex + 1 === end.index; }
  return empty;
}
export function wirisAddAnnotation(mathml, content, encoding) {
  if (mathml.indexOf('<annotation') !== -1) {
    const close = mathml.indexOf('</semantics>');
    return `${mathml.substring(0, close)}<annotation encoding="${encoding}">${content}</annotation>${mathml.substring(close)}`;
  }
  if (wirisIsEmpty(mathml)) {
    const inline = mathml.indexOf('/>'), nonInline = mathml.indexOf('>');
    const end = nonInline === inline ? inline : nonInline;
    return `${mathml.substring(0, end)}><semantics><annotation encoding="${encoding}">${content}</annotation></semantics></math>`;
  }
  const begin = mathml.indexOf('>') + 1, end = mathml.lastIndexOf('</math>');
  return `${mathml.substring(0, begin)}<semantics><mrow>${mathml.substring(begin, end)}</mrow><annotation encoding="${encoding}">${content}</annotation></semantics></math>`;
}
export function wirisRemoveSemantics(mathml) { return mathml.replace(/<semantics>\s*?(<mrow>)?/gm, '').replace(/(<\/mrow>)?\s*<annotation[\W\w]*?<\/semantics>/gm, ''); }
const encodeXml = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

export function exportMathML(latex) {
  const markup = renderMathMarkup(latex, true, 'mathml');
  const start = markup.indexOf('<math'), end = markup.lastIndexOf('</math>');
  if (start < 0 || end < start) throw new Error('No se pudo generar el MathML.');
  return wirisAddAnnotation(wirisRemoveSemantics(markup.slice(start, end + 7)), encodeXml(latex), 'LaTeX');
}

const tags = new Set('math semantics annotation mrow mi mn mo mfrac msqrt mroot msup msub msubsup munderover mover munder mtable mtr mtd mtext mstyle mspace menclose mpadded mphantom mfenced mmultiscripts mprescripts none merror'.split(' '));
const attributes = new Set('xmlns encoding display class mathvariant mathcolor mathbackground mathsize stretchy fence separator accent accentunder lspace rspace width height depth linethickness columnalign rowalign rowspacing columnspacing scriptlevel displaystyle form largeop movablelimits symmetric minsize maxsize notation columnlines rowlines columnspan rowspan'.split(' '));
export function importMathML(value) {
  if (typeof value !== 'string' || value.includes('\0') || new TextEncoder().encode(value).length > 64 * 1024 || /<!|<\?/.test(value)) throw new Error('Elige MathML de hasta 64 KB, sin declaraciones XML, entidades ni DTD.');
  if (!globalThis.DOMParser) throw new Error('Este navegador no permite leer MathML.');
  const document = new DOMParser().parseFromString(value, 'application/xml');
  const root = document.documentElement;
  if (!root || root.localName !== 'math' || document.querySelector('parsererror') || (root.namespaceURI && root.namespaceURI !== 'http://www.w3.org/1998/Math/MathML')) throw new Error('El MathML no es válido.');
  const elements = [root, ...root.querySelectorAll('*')];
  if (elements.length > 4096) throw new Error('El MathML contiene demasiados elementos.');
  for (const element of elements) {
    if (!tags.has(element.localName) || (element.namespaceURI && element.namespaceURI !== root.namespaceURI)) throw new Error('El MathML contiene elementos no permitidos.');
    for (const attribute of element.attributes) if (!attributes.has(attribute.name) || /^on/i.test(attribute.name)) throw new Error('El MathML contiene atributos no permitidos.');
  }
  const annotations = elements.filter(element => element.localName === 'annotation' && ['LaTeX', 'application/x-tex'].includes(element.getAttribute('encoding')));
  if (annotations.length !== 1 || annotations[0].children.length) throw new Error('Se necesita una anotación LaTeX única de WIRIS o application/x-tex.');
  const latex = annotations[0].textContent || '';
  if (new TextEncoder().encode(latex).length > MAX_FORMULA_BYTES) throw new Error('La fórmula de la anotación supera 8 KB.');
  renderMathMarkup(latex, true);
  return latex;
}
