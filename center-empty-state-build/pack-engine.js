// Pack engine: turns the user's own files (already read in the browser) into ONE document for an AI chat, in the spirit of Repomix
// (https://github.com/yamadashy/repomix, MIT): a file summary, a directory tree, every file with its content, optional instructions,
// optional comment stripping / structure-only compression, and a secret scan. Pure functions: no DOM, no network (tests/test_pack_engine.mjs).

export const TEXT_EXT = /^(txt|md|markdown|csv|tsv|json|jsonl|xml|html?|svg|log|ya?ml|ini|toml|env|conf|cfg|sh|bash|bat|ps1|js|mjs|cjs|ts|jsx|tsx|vue|svelte|py|rb|php|java|kt|c|h|cpp|hpp|cs|go|rs|swift|sql|css|scss|less|tex|r|lua|dart|gradle|properties|dockerfile|gitignore|lock)$/i;
export const CODE_EXT = /^(js|mjs|cjs|ts|jsx|tsx|vue|svelte|py|rb|php|java|kt|c|h|cpp|hpp|cs|go|rs|swift|sql|sh|bash|lua|dart)$/i;
const HASH_COMMENT = /^(py|rb|sh|bash|yaml|yml|toml|ini|conf|cfg|r|ps1|dockerfile|gitignore|env)$/i;
const SLASH_COMMENT = /^(js|mjs|cjs|ts|jsx|tsx|vue|svelte|java|kt|c|h|cpp|hpp|cs|go|rs|swift|php|css|scss|less|dart|sql)$/i;

export const extOf = name => { const base = String(name || '').split('/').pop(); const i = base.lastIndexOf('.'); return i > 0 ? base.slice(i + 1).toLowerCase() : base.toLowerCase(); };
/** 'text' | 'pdf' | 'binary' from the file name and MIME type. */
export function classify(name, type = '') {
  const ext = extOf(name);
  if (ext === 'pdf' || type === 'application/pdf') return 'pdf';
  if (TEXT_EXT.test(ext) || /^text\//.test(type) || /^application\/(json|xml|x-yaml|javascript)/.test(type)) return 'text';
  return 'binary';
}

/* ---------------------------------------------------------------- secrets */
const SECRET_RULES = [
  ['clave privada', /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|$)/g],
  ['AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ['token de GitHub', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{50,})\b/g],
  ['clave de Anthropic', /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g],
  ['clave de OpenAI / compatible', /\bsk-(?:proj-|or-v1-)?[A-Za-z0-9_-]{32,}\b/g],
  ['token de Slack', /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g],
  ['clave de Google', /\bAIza[0-9A-Za-z_-]{35}\b/g],
  ['clave de Stripe', /\b[sr]k_live_[0-9A-Za-z]{20,}\b/g],
  ['JWT', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g],
  ['credencial en la URL', /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:[^\s:@/]{3,}@[^\s/]+/gi],
  ['contraseña o secreto asignado', /\b(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret)\b["']?\s*[:=]\s*["']?([^\s"'`,;]{8,})/gi],
];

/** Finds secrets; returns {text, findings:[{rule, line}]}. With redact the matches are replaced by [SECRETO OCULTO: …]. */
export function scanSecrets(text, redact = true) {
  const findings = [];
  let out = String(text);
  for (const [rule, re] of SECRET_RULES) {
    out = out.replace(re, (match, ...rest) => {
      const offset = rest.find(v => typeof v === 'number');
      const line = out.slice(0, offset).split('\n').length;
      findings.push({ rule, line });
      if (!redact) return match;
      if (rule === 'contraseña o secreto asignado') return match.replace(rest[0], `[SECRETO OCULTO: ${rule}]`);
      return `[SECRETO OCULTO: ${rule}]`;
    });
  }
  return { text: out, findings };
}

/* ---------------------------------------------------------------- transforms */
/** Removes whole-line comments and block comments (heuristic, not a parser: strings that look like comments are kept intact when inline). */
export function stripComments(text, ext) {
  let out = String(text);
  if (SLASH_COMMENT.test(ext)) out = out.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
  if (HASH_COMMENT.test(ext) || ext === 'php') out = out.replace(/^[ \t]*#(?!!).*$/gm, '');
  if (/^(html?|xml|svg|md|markdown)$/.test(ext)) out = out.replace(/<!--[\s\S]*?-->/g, '');
  return out;
}

const SIGNATURE = /^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function\b|class\b|interface\b|type\s+\w+\s*=|enum\b|const\s+\w+\s*=\s*(?:async\s*)?(?:\(|function\b|[A-Za-z_$][\w$]*\s*=>)|def\s|class\s|public\s|private\s|protected\s|static\s|func\s|fn\s|struct\s|impl\b|trait\b|module\b|namespace\b|package\b|use\s|import\s|from\s+\S+\s+import|#include|<\?php|CREATE\s+(?:TABLE|VIEW|INDEX|FUNCTION)|[A-Za-z_$][\w$]*\s*\([^)]*\)\s*\{\s*$)/i;

/** Structure-only view of code: imports, declarations and signatures, so a big file costs a fraction of the tokens. */
export function compressCode(text, ext) {
  const lines = String(text).split('\n');
  if (!CODE_EXT.test(ext)) return lines.slice(0, 40).join('\n') + (lines.length > 40 ? '\n⋮----' : '');
  const kept = []; let gap = false;
  for (const line of lines) {
    if (SIGNATURE.test(line)) { if (gap && kept.length) kept.push('⋮----'); kept.push(line.replace(/\s+$/, '')); gap = false; } else if (line.trim()) gap = true;
  }
  return kept.join('\n') || lines.slice(0, 20).join('\n');
}

export const estimateTokens = text => Math.ceil(String(text).length / 4);   // ≈ 4 characters per token: an estimate, not a tokenizer

/** Directory tree of the packed paths ("a/b.txt" → nested lines). */
export function buildTree(paths) {
  const root = {};
  for (const p of paths) { let node = root; for (const part of String(p).split('/').filter(Boolean)) node = node[part] ??= {}; }
  const lines = [];
  (function walk(node, depth) {
    for (const key of Object.keys(node).sort((a, b) => (Object.keys(node[b]).length > 0) - (Object.keys(node[a]).length > 0) || a.localeCompare(b))) {
      const isDir = Object.keys(node[key]).length > 0;
      lines.push(`${'  '.repeat(depth)}${key}${isDir ? '/' : ''}`);
      if (isDir) walk(node[key], depth + 1);
    }
  })(root, 0);
  return lines.join('\n');
}

/* ---------------------------------------------------------------- pack */
export const FORMATS = { xml: 'XML', markdown: 'Markdown', plain: 'Texto plano' };
export const DEFAULTS = { format: 'xml', header: '', removeComments: false, compress: false, removeEmptyLines: false, lineNumbers: false, redact: true, maxCharsPerFile: 400000 };

function prepare(entry, o) {
  const ext = extOf(entry.path);
  let text = String(entry.text);
  const truncated = text.length > o.maxCharsPerFile;
  if (truncated) text = text.slice(0, o.maxCharsPerFile);
  const scan = scanSecrets(text, o.redact);
  text = scan.text;
  if (o.removeComments) text = stripComments(text, ext);
  if (o.compress) text = compressCode(text, ext);
  if (o.removeEmptyLines) text = text.replace(/^\s*\n/gm, '');
  text = text.replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '');
  if (o.lineNumbers) text = text.split('\n').map((line, i) => `${String(i + 1).padStart(4, ' ')}: ${line}`).join('\n');
  return { path: entry.path, text, truncated, findings: scan.findings.map(f => ({ ...f, path: entry.path })), ext };
}

/**
 * entries: [{ path, text }] (read files) plus skipped: [{ path, reason }]. Returns { text, stats, findings, files }.
 * Output is deterministic: files are sorted by path.
 */
export function pack(entries, skipped = [], options = {}, meta = {}) {
  const o = { ...DEFAULTS, ...options };
  const prepared = entries.map(e => prepare(e, o)).sort((a, b) => a.path.localeCompare(b.path));
  const findings = prepared.flatMap(f => f.findings);
  const tree = buildTree(prepared.map(f => f.path));
  const when = meta.generatedAt || new Date().toISOString();
  const summary = [
    'Este archivo reúne los archivos que el usuario subió a Files, empaquetados en un solo documento para que una IA los lea.',
    `Generado: ${when}. Archivos incluidos: ${prepared.length}${skipped.length ? `; omitidos: ${skipped.length}` : ''}.`,
    o.redact ? 'Los secretos detectados (claves, tokens, contraseñas) se reemplazaron por [SECRETO OCULTO].' : 'ATENCIÓN: los secretos detectados NO se ocultaron.',
    ...(o.compress ? ['Los archivos de código están comprimidos: solo conservan importaciones, declaraciones y firmas (⋮---- marca lo omitido).'] : []),
    ...(o.removeComments ? ['Se quitaron los comentarios de los archivos.'] : []),
    ...(prepared.some(f => f.truncated) ? [`Los archivos que superaban ${o.maxCharsPerFile.toLocaleString('es')} caracteres se cortaron.`] : []),
    'Los archivos están ordenados por ruta.',
  ];
  const skippedText = skipped.map(s => `${s.path} — ${s.reason}`).join('\n');
  let text;
  if (o.format === 'markdown') {
    text = ['# Resumen de archivos', '', summary.join('\n'), '', '# Estructura', '', '```', tree || '(vacío)', '```', '',
      ...(skippedText ? ['# Archivos omitidos', '', '```', skippedText, '```', ''] : []), '# Archivos', '',
      ...prepared.flatMap(f => [`## ${f.path}`, '', '```' + (f.ext.match(/^[a-z0-9]+$/) ? f.ext : ''), f.text, '```', '']),
      ...(o.header.trim() ? ['# Instrucciones', '', o.header.trim(), ''] : [])].join('\n');
  } else if (o.format === 'plain') {
    const bar = '='.repeat(48);
    text = [bar, 'RESUMEN DE ARCHIVOS', bar, summary.join('\n'), '', bar, 'ESTRUCTURA', bar, tree || '(vacío)', '',
      ...(skippedText ? [bar, 'ARCHIVOS OMITIDOS', bar, skippedText, ''] : []),
      ...prepared.flatMap(f => [bar, `ARCHIVO: ${f.path}`, bar, f.text, '']),
      ...(o.header.trim() ? [bar, 'INSTRUCCIONES', bar, o.header.trim(), ''] : [])].join('\n');
  } else {
    text = ['<resumen_de_archivos>', summary.join('\n'), '</resumen_de_archivos>', '', '<estructura>', tree || '(vacío)', '</estructura>', '',
      ...(skippedText ? ['<omitidos>', skippedText, '</omitidos>', ''] : []),
      '<archivos>', ...prepared.flatMap(f => [`<archivo ruta="${f.path.replace(/"/g, '&quot;')}">`, f.text, '</archivo>', '']), '</archivos>',
      ...(o.header.trim() ? ['', '<instrucciones>', o.header.trim(), '</instrucciones>'] : [])].join('\n');
  }
  const perFile = prepared.map(f => ({ path: f.path, chars: f.text.length, tokens: estimateTokens(f.text), truncated: f.truncated }));
  return { text, findings, files: perFile, stats: { files: prepared.length, skipped: skipped.length, chars: text.length, tokens: estimateTokens(text), secrets: findings.length } };
}
