// Lenguajes del editor de código: los mismos de los bloques de Hashcod Command, con sus mismos iconos (los 6 propios en SVG, los demás
// en PNG de Icons8 y los modernos con su insignia de dos letras). La lista sale de la misma fuente que los bloques
// (center-empty-state-build/hatch-extra-languages-data.js); aquí solo se añade la gramática de CodeMirror y las extensiones.
import HC_EXTRA from '../../center-empty-state-build/hatch-extra-languages-data.js';

// Gramática de CodeMirror para cada lenguaje (code-editor/editor-core.js). Los que no tienen una propia usan la más parecida, y si no
// hay ninguna parecida se ven como texto, sin colores.
const MODE = {
  react: 'jsx', javascript: 'js', typescript: 'ts', css: 'css', java: 'java', html: 'html', python: 'py',
  rust: 'rs', go: 'go', c: 'c', cpp: 'cpp', csharp: 'cs', coffee: 'coffee', dart: 'dart', dockerfile: 'dockerfile', erlang: 'erlang',
  haskell: 'haskell', json: 'json', julia: 'julia', kotlin: 'kt', lisp: 'lisp', lua: 'lua', markdown: 'md', matlab: 'octave',
  pascal: 'pascal', perl: 'perl', php: 'php', powershell: 'powershell', r: 'r', ruby: 'rb', scala: 'scala', shellscript: 'sh',
  solidity: 'c', sql: 'sql', swift: 'swift', vb: 'vb', yaml: 'yaml', xml: 'xml',
  // Modernos: la gramática más cercana.
  zig: 'c', nim: 'py', d: 'd', crystal: 'crystal', v: 'go', odin: 'c', carbon: 'cpp', c3: 'c', hare: 'c', mojo: 'py', hylo: 'swift',
  haxe: 'haxe', janet: 'lisp',
};

const CORE = [
  { id: 'react', label: 'React', filename: 'App.jsx', svg: 'react' },
  { id: 'javascript', label: 'JavaScript', filename: 'index.js', svg: 'javascript' },
  { id: 'css', label: 'CSS', filename: 'styles.css', svg: 'css' },
  { id: 'java', label: 'Java', filename: 'Main.java', svg: 'java' },
  { id: 'html', label: 'HTML', filename: 'index.html', svg: 'html' },
  { id: 'python', label: 'Python', filename: 'main.py', svg: 'python' },
];
const LOCAL = [
  { id: 'yaml', label: 'YAML', filename: 'config.yaml', badge: 'YA' },
  { id: 'xml', label: 'XML', filename: 'data.xml', badge: 'XM' },
  { id: 'txt', label: 'Texto', filename: 'notas.txt', badge: 'Tx' },
];

const extOf = filename => (/^dockerfile$/i.test(filename) ? 'dockerfile' : (filename.includes('.') ? filename.split('.').pop().toLowerCase() : ''));
const pick = l => ({ id: l.id, label: l.label, filename: l.filename, icon: /^https:\/\//.test(l.icon || '') ? l.icon : '', badge: l.badge || '', svg: l.svg || '' });
const modern = HC_EXTRA.filter(l => l.badge), classic = HC_EXTRA.filter(l => !l.badge);

// Primero los de los bloques principales, luego los demás de Hashcod Command, los modernos y por último YAML, XML y Texto.
export const LANGUAGES = [...CORE, ...classic.map(pick), ...modern.map(pick), ...LOCAL]
  .map(l => Object.freeze({ ...l, ext: extOf(l.filename), mode: MODE[l.id] || 'txt' }));
export const LANGUAGE_BY_ID = Object.fromEntries(LANGUAGES.map(l => [l.id, l]));

// Extensión → lenguaje: las de los archivos de ejemplo y las variantes habituales.
const ALIAS = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'react', tsx: 'react', ts: 'typescript', mts: 'typescript', cts: 'typescript',
  py: 'python', pyw: 'python', htm: 'html', h: 'c', hpp: 'cpp', cc: 'cpp', cxx: 'cpp', yml: 'yaml', yaml: 'yaml', sh: 'shellscript',
  bash: 'shellscript', zsh: 'shellscript', md: 'markdown', markdown: 'markdown', rb: 'ruby', kts: 'kotlin', svg: 'xml', ps1: 'powershell',
  pl: 'perl', pm: 'perl', m: 'matlab', sol: 'solidity', adb: 'ada', ads: 'ada', hs: 'haskell', erl: 'erlang', jl: 'julia', lsp: 'lisp',
  cl: 'lisp', gql: 'graphql', txt: 'txt', text: 'txt', log: 'txt', dockerfile: 'dockerfile',
};
const BY_EXT = {};
for (const l of LANGUAGES) if (l.ext && !BY_EXT[l.ext]) BY_EXT[l.ext] = l.id;
Object.assign(BY_EXT, ALIAS);

/** El lenguaje de un nombre de archivo (por su extensión); si no se reconoce, Texto. */
export function languageOf(name) {
  const base = String(name).split('/').pop() || '';
  return LANGUAGE_BY_ID[BY_EXT[extOf(base)]] || LANGUAGE_BY_ID.txt;
}
/** La gramática de CodeMirror para un archivo (TSX conserva TypeScript con JSX). */
export function modeOf(name) {
  return extOf(String(name).split('/').pop() || '') === 'tsx' ? 'tsx' : languageOf(name).mode;
}
