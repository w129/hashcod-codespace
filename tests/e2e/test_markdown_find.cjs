const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const esbuild = require(path.join(root, 'center-empty-state-build/node_modules/esbuild'));
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hashcod-markdown-find-'));
try {
  const compiled = path.join(directory, 'find.cjs');
  esbuild.buildSync({ entryPoints: [path.join(root, 'center-empty-state-build/markdown-find.js')], outfile: compiled, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent' });
  const { findMarkdownMatches, markSourceSegments } = require(compiled);

  for (const query of ['[x]', 'a*', '(x)', '\\', '^', '|', '{1}', '?', '$', '.', '+', 'ñ', 'ü', '😀']) {
    const text = `antes ${query} después ${query}`;
    const found = findMarkdownMatches(text, query);
    assert.equal(found.truncated, false);
    assert.equal(found.matches.length, 2, `${query} is literal, never a regular expression`);
    for (const match of found.matches) assert.equal(text.slice(match.start, match.end), query);
  }
  assert.deepEqual(findMarkdownMatches('Docker docker DOCKER', 'docker').matches, [{ start: 0, end: 6 }, { start: 7, end: 13 }, { start: 14, end: 20 }]);
  assert.deepEqual(findMarkdownMatches('Docker docker DOCKER', 'docker', true).matches, [{ start: 7, end: 13 }]);
  assert.equal(findMarkdownMatches('Ñandú ñandú', 'ñANDÚ').matches.length, 2);
  assert.deepEqual(findMarkdownMatches('a', ''), { matches: [], truncated: false });
  assert.deepEqual(findMarkdownMatches(null, 'x'), { matches: [], truncated: false });
  assert.deepEqual(findMarkdownMatches('a', 1), { matches: [], truncated: false });
  assert.deepEqual(findMarkdownMatches('x'.repeat(201), 'x'.repeat(201)), { matches: [], truncated: false });
  assert.equal(findMarkdownMatches('a'.repeat(2000), 'a').truncated, false);
  const limited = findMarkdownMatches('a'.repeat(1024 * 1024), 'a');
  assert.equal(limited.matches.length, 2000);
  assert.equal(limited.truncated, true);
  assert.deepEqual(findMarkdownMatches('aa aa aa', 'aa', false, 2), { matches: [{ start: 0, end: 2 }, { start: 3, end: 5 }], truncated: true });

  const crossing = markSourceSegments([{ text: 'ab', types: ['keyword'] }, { text: 'cd', types: ['string'] }], [{ start: 1, end: 3 }], 0);
  assert.equal(crossing.map(part => part.text).join(''), 'abcd');
  assert.equal(crossing.filter(part => part.match === 0).map(part => part.text).join(''), 'bc');
  assert(crossing.filter(part => part.match === 0).every(part => part.active));
  assert.deepEqual(crossing.map(part => part.types), [['keyword'], ['keyword'], ['string'], ['string']]);
  assert.deepEqual(markSourceSegments([], [], 0), []);
  assert.deepEqual(markSourceSegments([{ text: '', types: [] }], [], 0), []);

  const text = '# Título\r\n\tconst español = "😀";\r\n<script>alert(1)</script> &lt; fin fin';
  const queries = ['const español', '😀', '<script>', '&lt;', 'fin', '\r\n', '\t'];
  // Arbitrary token boundaries must not change search ranges or introduce HTML.
  for (let width = 1; width <= 11; width++) {
    const segments = [];
    for (let start = 0; start < text.length; start += width) segments.push({ text: text.slice(start, start + width), types: start % 2 ? ['keyword'] : [] });
    for (const query of queries) {
      const matches = findMarkdownMatches(text, query).matches;
      const marked = markSourceSegments(segments, matches, matches.length - 1);
      assert.equal(marked.map(part => part.text).join(''), text, 'source identity including CRLF, tabs, surrogate pairs and HTML-looking text');
      for (let index = 0; index < matches.length; index++) {
        assert.equal(marked.filter(part => part.match === index).map(part => part.text).join(''), query);
        assert(marked.filter(part => part.match === index).every(part => part.active === (index === matches.length - 1)));
      }
    }
  }
  const imported = 'primero\r\nsegundo\rtercero';
  const normalized = imported.replace(/\r\n?/g, '\n');
  assert.equal(findMarkdownMatches(normalized, 'tercero').matches[0].start, 16, 'normalized ranges match textarea UTF-16 selection offsets');
  assert.equal(imported, 'primero\r\nsegundo\rtercero', 'normalization for display does not mutate imported source');
  console.log('PASS: literal/Unicode/case search, bounded results, token-spanning marks, active matches and exact source identity');
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}
