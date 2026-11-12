// Preview for «:s» substitutions that touch many matches. The substitution itself is always done by the engine
// (@replit/codemirror-vim, «pcre» on: JavaScript regular expressions); this only counts and shows what would change, so the user
// can confirm before a large replace. Ranges: % (file), N,M, '<,'> (last visual selection, passed in), or the current line.

export interface Substitution { from: number; to: number; pattern: string; replacement: string; flags: string; }
export interface PreviewLine { line: number; before: string; after: string; }
export interface Preview { matches: number; lines: PreviewLine[]; error?: string; }

/** Parses «%s/a/b/g», «3,8s/a/b/», «s/a/b/gc», «substitute/a/b/». Returns null if the command is not a substitution. */
export function parseSubstitute(input: string, currentLine: number, lastLine: number, visual?: [number, number]): Substitution | null {
  const m = /^\s*(%|'<\s*,\s*'>|\d+\s*,\s*\d+|\d+|\.)?\s*s(?:ubstitute)?([^\w\s\\|"])(.*)$/.exec(input);
  if (!m) return null;
  const [, range, delim, rest] = m;
  const parts: string[] = [];
  let cur = '';
  for (let i = 0; i < rest.length; i++) {
    const c = rest[i];
    if (c === '\\' && i + 1 < rest.length) { cur += c + rest[++i]; continue; }
    if (c === delim && parts.length < 2) { parts.push(cur); cur = ''; continue; }
    cur += c;
  }
  parts.push(cur);
  if (parts.length < 2) return null;
  const [pattern, replacement, flags = ''] = parts;
  let from = currentLine, to = currentLine;
  if (range === '%') { from = 1; to = lastLine; }
  else if (range && range.startsWith("'<")) { if (!visual) return null; [from, to] = visual; }
  else if (range && range.includes(',')) { const [a, b] = range.split(',').map(x => parseInt(x, 10)); from = Math.min(a, b); to = Math.max(a, b); }
  else if (range && /^\d+$/.test(range)) { from = to = parseInt(range, 10); }
  return { from: Math.max(1, from), to: Math.min(lastLine, to), pattern, replacement, flags: flags.trim() };
}

/** Vim replacement syntax → JavaScript: \1 → $1, & → $&, \& → &, \n → newline, $ escaped. */
export function jsReplacement(r: string): string {
  let out = '';
  for (let i = 0; i < r.length; i++) {
    const c = r[i];
    if (c === '\\' && i + 1 < r.length) {
      const n = r[++i];
      out += /\d/.test(n) ? '$' + n : n === 'n' ? '\n' : n === 't' ? '\t' : n === '&' ? '&' : n === '$' ? '$$' : n;
    } else if (c === '&') out += '$&';
    else if (c === '$') out += '$$';
    else out += c;
  }
  return out;
}

/** Counts matches and computes the first changed lines; never touches the document. */
export function preview(doc: string, s: Substitution, ignoreCase: boolean, maxLines = 30): Preview {
  let re: RegExp;
  try { re = new RegExp(s.pattern, (s.flags.includes('g') ? 'g' : '') + (ignoreCase || s.flags.includes('i') ? 'i' : '')); }
  catch (e) { return { matches: 0, lines: [], error: (e as Error).message }; }
  const lines = doc.split('\n');
  const repl = jsReplacement(s.replacement);
  const out: Preview = { matches: 0, lines: [] };
  for (let ln = s.from; ln <= s.to && ln <= lines.length; ln++) {
    const text = lines[ln - 1];
    const count = s.flags.includes('g') ? (text.match(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g')) ?? []).filter(x => x !== undefined).length : (re.test(text) ? 1 : 0);
    re.lastIndex = 0;
    if (!count) continue;
    out.matches += count;
    if (out.lines.length < maxLines) out.lines.push({ line: ln, before: text, after: text.replace(re, repl) });
    re.lastIndex = 0;
  }
  return out;
}
