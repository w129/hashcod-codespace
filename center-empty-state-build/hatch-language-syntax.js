import { MODERN_LANGUAGES } from './hatch-modern-languages.js';
// Lightweight per-language tokenizer config for the extra language tablets. Not a full grammar (that would
// mean shipping ~40 TextMate grammars, multiplying the Hatch bundle several times over) — just enough
// comment/string/keyword rules per language to color real code meaningfully, reusing the same
// hatch-token-* classes the hand-rolled Java/JavaScript/Python/CSS tokenizers already use.

const C_LIKE = ['if', 'else', 'for', 'while', 'do', 'switch', 'case', 'break', 'continue', 'return', 'struct', 'enum', 'class', 'interface', 'public', 'private', 'protected', 'static', 'void', 'new', 'try', 'catch', 'finally', 'throw', 'import', 'package', 'namespace', 'using', 'true', 'false', 'null'];

export const LANG_SYNTAX = {
  rust: { line: '//', block: ['/*', '*/'], strings: ['"'], keywords: ['fn', 'let', 'mut', 'match', 'impl', 'trait', 'struct', 'enum', 'pub', 'use', 'mod', 'if', 'else', 'for', 'while', 'loop', 'return', 'true', 'false', 'None', 'Some', 'Ok', 'Err', 'self', 'Self'], types: ['String', 'Vec', 'Option', 'Result', 'i32', 'u32', 'i64', 'u64', 'bool', 'str'] },
  go: { line: '//', block: ['/*', '*/'], strings: ['"', '`'], keywords: ['func', 'package', 'import', 'var', 'const', 'type', 'struct', 'interface', 'return', 'if', 'else', 'for', 'range', 'switch', 'case', 'go', 'defer', 'chan', 'select', 'true', 'false', 'nil'], types: ['string', 'int', 'int64', 'bool', 'error', 'float64'] },
  c: { line: '//', block: ['/*', '*/'], strings: ['"', "'"], keywords: C_LIKE, types: ['int', 'char', 'float', 'double', 'long', 'short', 'unsigned', 'const'] },
  cpp: { line: '//', block: ['/*', '*/'], strings: ['"', "'"], keywords: [...C_LIKE, 'template', 'typename', 'virtual', 'const', 'auto', 'this'], types: ['int', 'char', 'float', 'double', 'bool', 'std', 'vector', 'string'] },
  csharp: { line: '//', block: ['/*', '*/'], strings: ['"'], keywords: [...C_LIKE, 'var', 'async', 'await', 'readonly', 'get', 'set'], types: ['string', 'int', 'bool', 'double', 'List', 'Task', 'void'] },
  php: { line: '//', block: ['/*', '*/'], strings: ['"', "'"], keywords: ['function', 'echo', 'return', 'if', 'else', 'elseif', 'foreach', 'for', 'while', 'class', 'public', 'private', 'protected', 'static', 'new', 'namespace', 'use', 'require', 'include', 'true', 'false', 'null'], types: [] },
  ruby: { line: '#', block: null, strings: ['"', "'"], keywords: ['def', 'end', 'class', 'module', 'if', 'elsif', 'else', 'unless', 'while', 'for', 'in', 'do', 'return', 'require', 'attr_accessor', 'puts', 'true', 'false', 'nil', 'self'], types: [] },
  swift: { line: '//', block: ['/*', '*/'], strings: ['"'], keywords: ['func', 'var', 'let', 'if', 'else', 'guard', 'for', 'in', 'while', 'switch', 'case', 'struct', 'class', 'enum', 'protocol', 'extension', 'import', 'return', 'true', 'false', 'nil', 'self'], types: ['String', 'Int', 'Double', 'Bool', 'Array'] },
  kotlin: { line: '//', block: ['/*', '*/'], strings: ['"'], keywords: ['fun', 'val', 'var', 'if', 'else', 'for', 'while', 'when', 'class', 'object', 'interface', 'return', 'import', 'package', 'true', 'false', 'null'], types: ['String', 'Int', 'Boolean', 'Double', 'List'] },
  typescript: { line: '//', block: ['/*', '*/'], strings: ['"', "'", '`'], keywords: ['const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'interface', 'type', 'class', 'extends', 'implements', 'import', 'export', 'from', 'async', 'await', 'true', 'false', 'null', 'undefined'], types: ['string', 'number', 'boolean', 'any', 'void'] },
  sql: { line: '--', block: ['/*', '*/'], strings: ["'"], keywords: ['SELECT', 'FROM', 'WHERE', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'ON', 'GROUP', 'BY', 'ORDER', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE', 'CREATE', 'TABLE', 'PRIMARY', 'KEY', 'NOT', 'NULL', 'AND', 'OR', 'AS', 'LIMIT'], types: [] },
  r: { line: '#', block: null, strings: ['"', "'"], keywords: ['function', 'if', 'else', 'for', 'while', 'repeat', 'return', 'library', 'TRUE', 'FALSE', 'NULL', 'NA'], types: [] },
  perl: { line: '#', block: null, strings: ['"', "'"], keywords: ['my', 'sub', 'if', 'elsif', 'else', 'unless', 'while', 'for', 'foreach', 'return', 'use', 'package', 'print'], types: [] },
  lua: { line: '--', block: ['--[[', ']]'], strings: ['"', "'"], keywords: ['function', 'end', 'if', 'then', 'else', 'elseif', 'for', 'while', 'do', 'return', 'local', 'require', 'true', 'false', 'nil'], types: [] },
  haskell: { line: '--', block: ['{-', '-}'], strings: ['"'], keywords: ['module', 'import', 'where', 'let', 'in', 'if', 'then', 'else', 'case', 'of', 'data', 'type', 'instance', 'class', 'do'], types: ['Int', 'String', 'Bool', 'Maybe', 'IO'] },
  scala: { line: '//', block: ['/*', '*/'], strings: ['"'], keywords: ['def', 'val', 'var', 'if', 'else', 'for', 'while', 'match', 'case', 'class', 'object', 'trait', 'extends', 'import', 'package', 'return', 'true', 'false', 'null'], types: ['String', 'Int', 'Boolean', 'List'] },
  dart: { line: '//', block: ['/*', '*/'], strings: ['"', "'"], keywords: ['void', 'var', 'final', 'const', 'if', 'else', 'for', 'while', 'class', 'extends', 'import', 'return', 'true', 'false', 'null', 'async', 'await'], types: ['String', 'int', 'double', 'bool', 'List'] },
  elixir: { line: '#', block: null, strings: ['"'], keywords: ['def', 'defmodule', 'do', 'end', 'if', 'else', 'unless', 'case', 'cond', 'for', 'import', 'alias', 'use', 'true', 'false', 'nil'], types: [] },
  erlang: { line: '%', block: null, strings: ['"'], keywords: ['module', 'export', 'fun', 'case', 'of', 'if', 'end', 'receive', 'when', 'true', 'false'], types: [] },
  clojure: { line: ';', block: null, strings: ['"'], keywords: ['defn', 'def', 'let', 'if', 'do', 'when', 'fn', 'ns', 'require', 'true', 'false', 'nil'], types: [] },
  julia: { line: '#', block: ['#=', '=#'], strings: ['"'], keywords: ['function', 'end', 'if', 'else', 'elseif', 'for', 'while', 'return', 'struct', 'module', 'using', 'import', 'true', 'false', 'nothing'], types: [] },
  matlab: { line: '%', block: null, strings: ["'"], keywords: ['function', 'end', 'if', 'else', 'elseif', 'for', 'while', 'return', 'true', 'false'], types: [] },
  groovy: { line: '//', block: ['/*', '*/'], strings: ['"', "'"], keywords: [...C_LIKE, 'def', 'println'], types: ['String', 'int', 'boolean', 'def'] },
  crystal: { line: '#', block: null, strings: ['"'], keywords: ['def', 'end', 'class', 'module', 'if', 'else', 'elsif', 'unless', 'while', 'for', 'in', 'return', 'require', 'puts', 'true', 'false', 'nil'], types: [] },
  nim: { line: '#', block: ['#[', ']#'], strings: ['"'], keywords: ['proc', 'func', 'let', 'var', 'const', 'if', 'elif', 'else', 'for', 'while', 'return', 'import', 'true', 'false'], types: ['string', 'int', 'bool'] },
  zig: { line: '//', block: null, strings: ['"'], keywords: ['fn', 'const', 'var', 'pub', 'if', 'else', 'for', 'while', 'return', 'struct', 'try', 'catch', 'true', 'false', 'null'], types: ['i32', 'u32', 'bool', 'void'] },
  solidity: { line: '//', block: ['/*', '*/'], strings: ['"'], keywords: ['pragma', 'contract', 'function', 'public', 'private', 'external', 'internal', 'view', 'returns', 'if', 'else', 'for', 'while', 'require', 'emit', 'event', 'true', 'false'], types: ['uint256', 'address', 'bool', 'string', 'mapping'] },
  powershell: { line: '#', block: ['<#', '#>'], strings: ['"', "'"], keywords: ['function', 'param', 'if', 'else', 'elseif', 'foreach', 'while', 'return', 'true', 'false', '$null'], types: [] },
  shellscript: { line: '#', block: null, strings: ['"', "'"], keywords: ['if', 'then', 'else', 'elif', 'fi', 'for', 'in', 'do', 'done', 'while', 'function', 'echo', 'return', 'export'], types: [] },
  yaml: { line: '#', block: null, strings: ['"', "'"], keywords: ['true', 'false', 'null'], types: [] },
  toml: { line: '#', block: null, strings: ['"', "'"], keywords: ['true', 'false'], types: [] },
  json: { line: null, block: null, strings: ['"'], keywords: ['true', 'false', 'null'], types: [] },
  graphql: { line: '#', block: null, strings: ['"'], keywords: ['query', 'mutation', 'subscription', 'type', 'input', 'enum', 'interface', 'fragment', 'on', 'true', 'false', 'null'], types: ['String', 'Int', 'Boolean', 'ID', 'Float'] },
  'objective-c': { line: '//', block: ['/*', '*/'], strings: ['"'], keywords: [...C_LIKE, '@interface', '@implementation', '@property', '@end', 'self'], types: ['NSString', 'NSArray', 'NSDictionary', 'BOOL', 'id'] },
  fsharp: { line: '//', block: ['(*', '*)'], strings: ['"'], keywords: ['let', 'rec', 'if', 'then', 'else', 'match', 'with', 'for', 'in', 'while', 'module', 'open', 'type', 'true', 'false'], types: ['string', 'int', 'bool', 'list'] },
  ocaml: { line: null, block: ['(*', '*)'], strings: ['"'], keywords: ['let', 'rec', 'if', 'then', 'else', 'match', 'with', 'for', 'while', 'module', 'open', 'type', 'fun', 'true', 'false'], types: ['string', 'int', 'bool', 'list'] },
  pascal: { line: '//', block: ['{', '}'], strings: ["'"], keywords: ['program', 'begin', 'end', 'var', 'if', 'then', 'else', 'for', 'to', 'do', 'while', 'function', 'procedure', 'true', 'false'], types: ['integer', 'string', 'boolean', 'real'] },
  dockerfile: { line: '#', block: null, strings: ['"'], keywords: ['FROM', 'RUN', 'CMD', 'COPY', 'ADD', 'WORKDIR', 'EXPOSE', 'ENV', 'ENTRYPOINT', 'ARG', 'LABEL', 'USER'], types: [] },
  ada: { line: '--', block: null, strings: ['"'], keywords: ['procedure', 'function', 'is', 'begin', 'end', 'if', 'then', 'else', 'elsif', 'loop', 'for', 'while', 'return', 'with', 'use', 'true', 'false'], types: [] },
  vb: { line: "'", block: null, strings: ['"'], keywords: ['Sub', 'Function', 'End', 'If', 'Then', 'Else', 'For', 'Next', 'While', 'Dim', 'As', 'Return', 'True', 'False', 'Nothing'], types: ['String', 'Integer', 'Boolean'] },
  bash: { line: '#', block: null, strings: ['"', "'"], keywords: ['if', 'then', 'else', 'elif', 'fi', 'for', 'in', 'do', 'done', 'while', 'function', 'echo', 'return', 'export'], types: [] },
  objectivecpp: { line: '//', block: ['/*', '*/'], strings: ['"'], keywords: C_LIKE, types: [] },
  markdown: { line: null, block: null, strings: [], keywords: [], types: [] },
  prolog: { line: '%', block: null, strings: ["'"], keywords: ['true', 'false'], types: [] },
  scheme: { line: ';', block: null, strings: ['"'], keywords: ['define', 'lambda', 'if', 'cond', 'let', 'begin'], types: [] },
  lisp: { line: ';', block: null, strings: ['"'], keywords: ['defun', 'let', 'if', 'cond', 'setq', 'progn'], types: [] },
  purescript: { line: '--', block: ['{-', '-}'], strings: ['"'], keywords: ['module', 'import', 'where', 'let', 'in', 'if', 'then', 'else', 'case', 'of', 'data', 'type', 'do'], types: ['Int', 'String', 'Boolean'] },
  elm: { line: '--', block: ['{-', '-}'], strings: ['"'], keywords: ['module', 'import', 'let', 'in', 'if', 'then', 'else', 'case', 'of', 'type'], types: ['Int', 'String', 'Bool'] },
  cobol: { line: '*', block: null, strings: ["'"], keywords: ['IDENTIFICATION', 'DIVISION', 'PROGRAM-ID', 'PROCEDURE', 'DISPLAY', 'MOVE', 'IF', 'ELSE', 'END-IF', 'PERFORM', 'STOP', 'RUN'], types: [] },
  coffee: { line: '#', block: null, strings: ['"', "'"], keywords: ['class', 'if', 'else', 'unless', 'for', 'while', 'return', 'true', 'false', 'null'], types: [] },
  ...Object.fromEntries(MODERN_LANGUAGES.map(item => [item.id, item.syntax])),
};

const DEFAULT_SYNTAX = { line: '//', block: ['/*', '*/'], strings: ['"', "'"], keywords: [], types: [] };

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const cache = new Map();

export function languageTokenizer(langId) {
  if (cache.has(langId)) return cache.get(langId);
  const cfg = LANG_SYNTAX[langId] || DEFAULT_SYNTAX;
  const alt = [];
  if (cfg.block) alt.push(escapeRe(cfg.block[0]) + '[\\s\\S]*?' + escapeRe(cfg.block[1]));
  if (cfg.line) alt.push(escapeRe(cfg.line) + '[^\\n]*');
  if (cfg.strings.includes('"')) alt.push('"(?:\\\\.|[^"\\\\])*"');
  if (cfg.strings.includes("'")) alt.push("'(?:\\\\.|[^'\\\\])*'");
  if (cfg.strings.includes('`')) alt.push('`(?:\\\\.|[^`\\\\])*`');
  if (cfg.keywords.length) alt.push('\\b(?:' + cfg.keywords.map(escapeRe).join('|') + ')\\b');
  if (cfg.types.length) alt.push('\\b(?:' + cfg.types.map(escapeRe).join('|') + ')\\b');
  alt.push('\\b\\d+(?:\\.\\d+)?\\b');
  const pattern = new RegExp('(' + alt.join('|') + ')', 'g');
  const typeSet = new Set(cfg.types);
  const result = { pattern, classify(token) {
    if (cfg.block && token.startsWith(cfg.block[0])) return 'hatch-token-comment';
    if (cfg.line && token.startsWith(cfg.line)) return 'hatch-token-comment';
    if (/^["'`]/.test(token)) return 'hatch-token-string';
    if (/^\d/.test(token)) return 'hatch-token-number';
    if (typeSet.has(token)) return 'hatch-token-type';
    return 'hatch-token-keyword';
  } };
  cache.set(langId, result);
  return result;
}

export function tokenizeToParts(code, langId) {
  const { pattern, classify } = languageTokenizer(langId);
  pattern.lastIndex = 0;
  const parts = [];
  let last = 0;
  let match;
  while ((match = pattern.exec(code)) !== null) {
    if (match.index > last) parts.push({ text: code.slice(last, match.index), cls: null });
    parts.push({ text: match[0], cls: classify(match[0]) });
    last = pattern.lastIndex;
  }
  if (last < code.length) parts.push({ text: code.slice(last), cls: null });
  return parts;
}

