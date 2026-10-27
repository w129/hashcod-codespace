const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { verifyMathSymbols } = require('../../scripts/build-math-symbols.cjs');
const root = path.resolve(__dirname, '../..');
assert.equal(verifyMathSymbols().count, 2000);
const symbols = JSON.parse(fs.readFileSync(path.join(root, 'center-empty-state-build/math-symbols.json'), 'utf8'));
for (const character of '∑∫∞√≤≥≠±×÷αβπℝℤℕ') assert(symbols.some(symbol => symbol.char === character), `Common symbol missing: ${character}`);
assert(symbols.some(symbol => symbol.char.codePointAt(0) > 0xffff), 'Supplementary mathematical alphabets are real characters');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hashcod-math-symbols-'));
try {
  fs.mkdirSync(path.join(temp, 'center-empty-state-build'), { recursive: true });
  for (const [description, mutate] of [
    ['missing item', value => value.pop()],
    ['duplicate character', value => { value[1] = value[0]; }],
    ['not a single character', value => { value[0] = { ...value[0], char: 'ab' }; }],
    ['invisible character', value => { value[0] = { ...value[0], id: 'u-2061', char: '\u2061', codepoint: 'U+2061' }; }],
  ]) {
    const value = structuredClone(symbols); mutate(value);
    fs.writeFileSync(path.join(temp, 'center-empty-state-build/math-symbols.json'), JSON.stringify(value));
    fs.copyFileSync(path.join(root, 'center-empty-state-build/math-symbol-fonts.json'), path.join(temp, 'center-empty-state-build/math-symbol-fonts.json'));
    assert.throws(() => verifyMathSymbols(temp), undefined, description);
  }
} finally { fs.rmSync(temp, { recursive: true, force: true }); }
console.log('PASS: exact 2000 visible mathematical Unicode characters, real font/license hashes, common symbols and invalid-catalog rejection');
