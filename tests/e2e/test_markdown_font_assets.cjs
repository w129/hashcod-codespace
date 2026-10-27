const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { verifyMarkdownFonts, writeFontLicenseStylesheet } = require('../../scripts/build-markdown-fonts.cjs');
const root = path.resolve(__dirname, '../..');
const result = verifyMarkdownFonts(root);
assert.equal(result.families, 1000);
assert(result.bytes > 1000000);
writeFontLicenseStylesheet(root);
const licenses = fs.readFileSync(path.join(root, 'components/markdown/font-licenses.css'), 'utf8');
assert.equal((licenses.match(/^\/\* Font family: /gm) || []).length, 1000);
for (const font of JSON.parse(fs.readFileSync(path.join(root, 'center-empty-state-build/markdown-fonts.json'), 'utf8'))) {
  assert(licenses.includes(`Font family: ${font.family}\n`));
  assert(licenses.includes(fs.readFileSync(path.join(root, font.licensePath.slice(1)), 'utf8')));
}
// Test the trust boundary too: missing/wrong catalogs must fail instead of silently falling back.
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hashcod-font-assets-'));
try {
  fs.mkdirSync(path.join(directory, 'center-empty-state-build'));
  fs.writeFileSync(path.join(directory, 'center-empty-state-build/markdown-fonts.json'), '[]');
  assert.throws(() => verifyMarkdownFonts(directory), /exactly 1000/);
} finally { fs.rmSync(directory, { recursive: true, force: true }); }
console.log('PASS: 1000 real distinct font assets, unique IDs/families/hashes, licenses and invalid-catalog rejection');
