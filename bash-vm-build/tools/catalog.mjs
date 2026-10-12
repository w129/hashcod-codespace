// Reads bash-it's component metadata (about-alias / about-plugin / about-completion lines, theme names) into a small JSON for the page.
import fs from 'node:fs';
import path from 'node:path';
const [root, out] = process.argv.slice(2);
const kinds = [['aliases', 'alias', /\.aliases\.bash$/, /about-alias\s+(['"])(.*?)\1/], ['plugins', 'plugin', /\.plugin\.bash$/, /about-plugin\s+(['"])(.*?)\1/], ['completion', 'completion', /\.completion\.bash$/, /about-completion\s+(['"])(.*?)\1/]];
const result = {};
for (const [dir, type, suffix, about] of kinds) {
  const base = path.join(root, dir, 'available');
  result[type] = fs.readdirSync(base).filter(f => suffix.test(f)).sort().map(f => ({ name: f.replace(suffix, ''), about: (fs.readFileSync(path.join(base, f), 'utf8').match(about) || [])[2] || '' }));
}
const themes = path.join(root, 'themes');
result.theme = fs.readdirSync(themes).filter(d => fs.existsSync(path.join(themes, d, `${d}.theme.bash`))).sort().map(name => ({ name, about: '' }));
fs.writeFileSync(out, JSON.stringify(result));
console.log('catalog:', Object.entries(result).map(([k, v]) => `${k}=${v.length}`).join(' '));
