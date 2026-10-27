// Validate the committed self-hosted font catalog before either distribution builds.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');

function verifyMarkdownFonts(projectRoot = root) {
  const fonts = JSON.parse(fs.readFileSync(path.join(projectRoot, 'center-empty-state-build/markdown-fonts.json'), 'utf8'));
  assert.equal(fonts.length, 1000, 'The catalog must contain exactly 1000 font families');
  const ids = new Set(), families = new Set(), hashes = new Set();
  let bytes = 0;
  for (const font of fonts) {
    assert.match(font.id, /^[a-z0-9][a-z0-9-]+$/);
    assert.equal(typeof font.family, 'string');
    assert(font.family.length > 0 && font.family.length <= 150 && !/[\x00-\x1f]/.test(font.family));
    assert(!ids.has(font.id), `Repeated id: ${font.id}`);
    assert(!families.has(font.family.toLocaleLowerCase('en')), `Repeated family: ${font.family}`);
    assert(!hashes.has(font.sha256), `Repeated font binary: ${font.id}`);
    ids.add(font.id); families.add(font.family.toLocaleLowerCase('en')); hashes.add(font.sha256);
    assert.equal(font.url, `/components/markdown/fonts/${font.id}.woff2`);
    assert.equal(font.licensePath, `/components/markdown/fonts/licenses/${font.id}.txt`);
    assert(Number.isInteger(font.weight) && font.weight >= 100 && font.weight <= 1000);
    assert.match(font.packageVersion, /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/);
    const content = fs.readFileSync(path.join(projectRoot, font.url.slice(1)));
    assert.equal(content.subarray(0, 4).toString('ascii'), 'wOF2');
    assert.equal(crypto.createHash('sha256').update(content).digest('hex'), font.sha256, `Invalid checksum: ${font.id}`);
    const license = fs.readFileSync(path.join(projectRoot, font.licensePath.slice(1)));
    assert(license.toString('utf8').trim().length > 100, `Missing license: ${font.id}`);
    assert.equal(crypto.createHash('sha256').update(license).digest('hex'), font.licenseSha256, `Invalid license checksum: ${font.id}`);
    bytes += content.length;
  }
  const fontFiles = fs.readdirSync(path.join(projectRoot, 'components/markdown/fonts')).filter(name => name.endsWith('.woff2'));
  assert.equal(fontFiles.length, 1000, 'The served font directory must match the catalog');
  return { families: fonts.length, bytes };
}

function writeFontLicenseStylesheet(projectRoot = root) {
  const fonts = JSON.parse(fs.readFileSync(path.join(projectRoot, 'center-empty-state-build/markdown-fonts.json'), 'utf8'));
  const comments = fonts.map(font => {
    const original = fs.readFileSync(path.join(projectRoot, font.licensePath.slice(1)));
    const license = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(original);
    if (`${font.family}${font.id}${license}`.includes('*/')) throw new Error(`Unsafe CSS comment in font license: ${font.id}`);
    return `/* Font family: ${font.family}\nFontsource package: @fontsource/${font.id}@${font.packageVersion}\n\n${license}\n*/\n`;
  });
  fs.writeFileSync(path.join(projectRoot, 'components/markdown/font-licenses.css'), comments.join('\n'));
}

module.exports = { verifyMarkdownFonts, writeFontLicenseStylesheet };
if (require.main === module) {
  const extracted = spawnSync(process.platform === 'win32' ? 'python' : 'python3', [path.join(__dirname, 'extract-markdown-fonts.py')], { stdio: 'inherit', timeout: 120000 });
  if (extracted.error) throw extracted.error;
  if (extracted.status !== 0) throw new Error('Failed to extract the committed font archive');
  const result = verifyMarkdownFonts();
  writeFontLicenseStylesheet();
  console.log(`PASS: ${result.families} distinct self-hosted WOFF2 families and licenses (${result.bytes} bytes), verified SHA256`);
}
