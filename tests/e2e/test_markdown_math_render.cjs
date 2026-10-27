const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '../..');
const build = path.join(root, 'center-empty-state-build');
async function main() {
  const esbuild = require(path.join(build, 'node_modules/esbuild'));
  const React = require(path.join(build, 'node_modules/react'));
  const { renderToStaticMarkup } = require(path.join(build, 'node_modules/react-dom/server'));
  const target = path.join(build, '.math-render-test.mjs');
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'hashcod-math-'));
  let server, browser;
  try {
    await esbuild.build({ stdin: { contents: "export { Markdown } from './control-ui/markdown.jsx'; export { MathFormula } from './MarkdownMath.jsx'; export * from './math-safe.js'; export * from './wiris-mathml.js';", resolveDir: build }, bundle: true, packages: 'external', platform: 'node', format: 'esm', outfile: target, loader: { '.css': 'empty' }, logLevel: 'silent' });
    const module = await import(pathToFileURL(target));
    const render = content => renderToStaticMarkup(React.createElement(module.Markdown, { content }));
    const source = 'Inline $x^2+y^2=z^2$.\n\n$$\n\\frac{1}{2}+\\sqrt{x}\n$$\n\n`$literal$`\n\n==Importante==';
    const html = render(source);
    assert.equal((html.match(/data-math-formula="true"/g) || []).length, 2);
    assert(html.includes('class="katex"')); assert(html.includes('<math')); assert(html.includes('$literal$'));
    assert(html.includes('<mark>Importante</mark>'));
    assert.equal(source, 'Inline $x^2+y^2=z^2$.\n\n$$\n\\frac{1}{2}+\\sqrt{x}\n$$\n\n`$literal$`\n\n==Importante==');
    for (const value of ['\\href{javascript:alert(1)}{x}', '\\includegraphics{https://example.com/x}', '\\htmlStyle{background:url(x)}{x}', '\\newcommand{\\x}{x}\\x', '\\input{/etc/passwd}']) assert.throws(() => module.renderMathMarkup(value), /no permitida/);
    assert.throws(() => module.renderMathMarkup('x'.repeat(8193)), /8 KB/);
    assert.throws(() => module.renderMathMarkup('\\frac{'), /interpretar/);
    const matrix = '\\begin{matrix}' + Array(1000).fill('x').join('&') + '\\end{matrix}';
    assert.throws(() => module.renderMathMarkup(matrix), /compleja/);
    const outputBudget = render(Array(100).fill('$\\frac{\\sqrt{x^2+1}}{x+1}$').join(' '));
    assert((outputBudget.match(/data-math-formula="true"/g) || []).length < 100, 'aggregate generated output is bounded');
    assert(Buffer.byteLength(outputBudget) < 300000, 'no excessive generated DOM markup');
    const largeMath = render('$x$ '.repeat(262144));
    assert(!largeMath.includes('data-math-formula')); assert(!largeMath.includes('hmdm-invalid'));
    assert(largeMath.includes('documento extenso')); assert(largeMath.includes('$x$ $x$'));
    const dense = render(Array(150).fill('$x$').join(' '));
    assert.equal((dense.match(/data-math-formula="true"/g) || []).length, 100);
    assert(dense.includes('límite de tamaño o cantidad'));
    assert(!render(Array(120).fill('```math-display\nx^2\n```').join('\n\n')).includes('data-math-formula'), 'authored fence language cannot bypass the formula budget');
    for (const language of ['math-display.foo', 'math-display💥', 'math-display:abc', 'math-inline', 'math-literal']) assert(!render('```' + language + '\nx^2\n```').includes('data-math-formula'), 'fence prefixes cannot spoof generated math origin');
    assert(!render('<code class="language-math-display" data-math-kind="display">x^2</code>').includes('data-math-formula'), 'raw HTML cannot spoof generated math origin');
    assert(!render('<script>globalThis.mathXss=1</script>').includes('<script>'));
    const exported = module.exportMathML('\\frac{1}{2} + x^2');
    assert(exported.startsWith('<math')); assert(exported.includes('encoding="LaTeX"'));
    assert.equal(module.wirisRemoveSemantics('<math><semantics><mrow><mi>x</mi></mrow><annotation encoding="LaTeX">x</annotation></semantics></math>'), '<math><mi>x</mi></math>');
    const css = fs.readFileSync(path.join(build, 'math-katex.css'), 'utf8');
    assert(css.includes('/components/markdown/katex/fonts/')); assert(!/url\(["']?https?:/.test(css));
    const parsed = require(path.join(build, 'node_modules/postcss')).parse(css);
    let faces = 0;
    parsed.walkAtRules('font-face', rule => rule.walkDecls('font-family', declaration => { assert.match(declaration.value, /^(?:KaTeX_[A-Za-z0-9]+|"KaTeX_[A-Za-z0-9]+"|'KaTeX_[A-Za-z0-9]+')$/); faces++; }));
    assert(faces >= 20, 'valid single-family @font-face descriptors are preserved');
    const { chromium } = require('playwright');
    const browserBundle = path.join(temporary, 'math-test.js');
    await esbuild.build({ stdin: { contents: "import * as math from './wiris-mathml.js'; window.mathIntegration=math;", resolveDir: build }, bundle: true, platform: 'browser', outfile: browserBundle, logLevel: 'silent' });
    server = http.createServer((request, response) => {
      if (request.url === '/math-test.js') { response.setHeader('Content-Type', 'application/javascript'); return response.end(fs.readFileSync(browserBundle)); }
      if (request.url === '/katex.css') { response.setHeader('Content-Type', 'text/css'); return response.end(css); }
      if (/^\/components\/markdown\/katex\/fonts\/KaTeX_[A-Za-z0-9_-]+\.(woff2?|ttf)$/.test(request.url)) { response.setHeader('Content-Type', 'font/woff2'); return response.end(fs.readFileSync(path.join(root, request.url))); }
      response.end('<!doctype html><link rel="stylesheet" href="/katex.css">' + module.renderMathMarkup('\\frac{1}{2}', true) + '<script src="/math-test.js"></script>');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const page = await browser.newPage(); await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.evaluate(() => document.fonts.ready);
    assert(await page.evaluate(() => document.fonts.check('16px KaTeX_Main') && [...document.fonts].some(face => face.family === 'KaTeX_Main' && face.status === 'loaded')), 'real KaTeX fonts load for the rendered fraction');
    const checked = await page.evaluate(() => {
      const math = window.mathIntegration;
      const value = '\\frac{1}{2} + x^2';
      if (math.importMathML(math.exportMathML(value)) !== value) throw new Error('WIRIS roundtrip');
      if (math.importMathML(math.exportMathML('\\color{red}{x}')) !== '\\color{red}{x}') throw new Error('colored MathML roundtrip');
      if (math.importMathML('<math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><mi>x</mi><annotation encoding="application/x-tex">x</annotation></semantics></math>') !== 'x') throw new Error('KaTeX annotation');
      const invalid = ['<!DOCTYPE math [<!ENTITY x SYSTEM "file:///etc/passwd">]><math>&x;</math>', '<math><script>alert(1)</script><annotation encoding="LaTeX">x</annotation></math>', '<math onclick="alert(1)"><annotation encoding="LaTeX">x</annotation></math>', '<math><annotation encoding="LaTeX">x</annotation><annotation encoding="LaTeX">y</annotation></math>', '<math><annotation encoding="LaTeX"><mrow>x</mrow></annotation></math>', '<math><mi>x</mi></math>', '<math xmlns="http://example.com"><annotation encoding="LaTeX">x</annotation></math>', '<math><annotation encoding="LaTeX">\\href{javascript:alert(1)}{x}</annotation></math>'];
      for (const xml of invalid) { let rejected = false; try { math.importMathML(xml); } catch { rejected = true; } if (!rejected) throw new Error('Unsafe MathML accepted: ' + xml); }
      return invalid.length;
    });
    assert.equal(checked, 8);
    console.log('PASS: inline/block KaTeX Markdown, literal code/marks, safe rendering/limits, local fonts and original WIRIS MathML roundtrip with hostile XML rejection');
  } finally { if (browser) await browser.close(); if (server) await new Promise(resolve => server.close(resolve)); fs.rmSync(target, { force: true }); fs.rmSync(temporary, { recursive: true, force: true }); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
