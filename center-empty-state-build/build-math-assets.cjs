const fs = require('node:fs');
const path = require('node:path');
const postcss = require('postcss');
const source = path.join(__dirname, 'node_modules/katex');
const target = path.join(__dirname, '../components/markdown/katex');
fs.mkdirSync(path.join(target, 'fonts'), { recursive: true });
const parsed = postcss.parse(fs.readFileSync(path.join(source, 'dist/katex.min.css'), 'utf8').replace(/url\(fonts\//g, 'url(/components/markdown/katex/fonts/'));
parsed.walkDecls('font-family', declaration => {
  if (declaration.parent.type !== 'atrule' && /^(?:KaTeX_[A-Za-z0-9]+|"KaTeX_[A-Za-z0-9]+"|'KaTeX_[A-Za-z0-9]+')$/.test(declaration.value)) declaration.value += ',HashcodMathSymbols';
});
const css = parsed.toString();
fs.writeFileSync(path.join(__dirname, 'math-katex.css'), '/* Generated from KaTeX 0.19.1 (MIT); fonts are served from this origin. */\n' + css);
for (const file of fs.readdirSync(path.join(source, 'dist/fonts'))) if (/\.(woff2?|ttf)$/.test(file)) fs.copyFileSync(path.join(source, 'dist/fonts', file), path.join(target, 'fonts', file));
fs.copyFileSync(path.join(source, 'LICENSE'), path.join(target, 'KATEX-LICENSE'));
fs.mkdirSync(path.join(__dirname, 'math-licenses'), { recursive: true });
fs.copyFileSync(path.join(source, 'LICENSE'), path.join(__dirname, 'math-licenses/KATEX-LICENSE'));
console.log('Built self-hosted KaTeX stylesheet and fonts');
