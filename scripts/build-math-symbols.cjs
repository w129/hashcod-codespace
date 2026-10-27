const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');

function verifyMathSymbols(base = root) {
  const symbols = JSON.parse(fs.readFileSync(path.join(base, 'center-empty-state-build/math-symbols.json'), 'utf8'));
  const font = JSON.parse(fs.readFileSync(path.join(base, 'center-empty-state-build/math-symbol-fonts.json'), 'utf8'));
  assert.equal(symbols.length, 2000, 'Exactly 2000 characters are required');
  const ids = new Set(), chars = new Set(), cps = new Set();
  for (const symbol of symbols) {
    assert.equal([...symbol.char].length, 1);
    const cp = symbol.char.codePointAt(0);
    assert.equal(symbol.id, `u-${cp.toString(16).toUpperCase()}`);
    assert.equal(symbol.codepoint, `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`);
    assert(!/[\p{C}\p{M}\p{Z}]/u.test(symbol.char), 'Invisible/unassigned/combining characters are not picker symbols');
    assert(!ids.has(symbol.id) && !chars.has(symbol.char) && !cps.has(cp), 'Every character must be different');
    ids.add(symbol.id); chars.add(symbol.char); cps.add(cp);
    assert(symbol.name && symbol.name.length <= 150 && typeof symbol.glyph === 'string' && symbol.glyph.length > 0);
    assert(typeof symbol.category === 'string' && Array.isArray(symbol.keywords) && symbol.keywords.every(value => typeof value === 'string'));
    if (symbol.sourceProperty === 'Math') assert(/\p{Math}/u.test(symbol.char));
    else assert(symbol.sourceProperty === 'Greek mathematical notation' && /\p{Script=Greek}/u.test(symbol.char) && /\p{L}/u.test(symbol.char));
    if (symbol.latex) assert.equal(typeof symbol.latex, 'string');
  }
  assert.equal(font.catalogCount, 2000);
  assert.equal(font.url, '/components/markdown/math-fonts/stix-two-math.woff2');
  assert.equal(font.licenseFile, '/components/markdown/math-fonts/STIX-TWO-MATH-LICENSE.txt');
  const binary = fs.readFileSync(path.join(base, font.url.slice(1)));
  assert.equal(binary.length, font.size);
  assert.equal(binary.subarray(0, 4).toString(), 'wOF2');
  assert.equal(crypto.createHash('sha256').update(binary).digest('hex'), font.sha256);
  const license = fs.readFileSync(path.join(base, font.licenseFile.slice(1)));
  assert.equal(crypto.createHash('sha256').update(license).digest('hex'), font.licenseSha256);
  const css = fs.readFileSync(path.join(base, 'center-empty-state-build/math-symbols.css'), 'utf8');
  assert(css.includes(`?v=${font.sha256.slice(0, 12)}`));
  assert(css.startsWith('/*!') && css.includes(license.toString('utf8')), 'Full original font license must survive CSS minification');
  const range = /unicode-range:([^}]+)/.exec(css)?.[1];
  assert(range, 'Missing font coverage restriction');
  const declared = new Set(range.split(',').map(value => Number.parseInt(value.slice(2), 16)));
  assert.equal(declared.size, 2000);
  for (const cp of cps) assert(declared.has(cp), 'Every catalog character is covered by the font-face rule');
  return { count: symbols.length, bytes: binary.length };
}
module.exports = { verifyMathSymbols };
if (require.main === module) {
  const result = verifyMathSymbols();
  console.log(`PASS: ${result.count} mathematical characters and original WOFF2/license hashes (${result.bytes} bytes)`);
}
