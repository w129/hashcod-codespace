const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const build = path.resolve(__dirname, '../../center-empty-state-build');
const esbuild = require(path.join(build, 'node_modules/esbuild'));

async function main() {
  const compiled = path.join(build, '.markdown-highlight-test.mjs');
  await esbuild.build({ stdin: { contents: "export * from './markdown-highlight-engine.js';export * from './markdown-highlight-client.js';", resolveDir: build }, outfile: compiled, bundle: true, packages: 'external', platform: 'node', format: 'esm', logLevel: 'silent' });
  try {
    const { tokenizeMarkdownSource, highlightSource, HIGHLIGHT_LANGUAGES } = await import(pathToFileURL(compiled));
    const source = '# Título\r\n\r\n**Hola**\t[enlace](https://example.test)\n\n```js\nconst x = 2;\n```\n';
    const markdown = tokenizeMarkdownSource(source, 'markdown');
    assert.equal(markdown.engine, 'prism'); assert(markdown.segments.some(segment => segment.types.length));
    assert.equal(markdown.segments.map(segment => segment.text).join(''), source);
    const samples = { javascript: 'const answer = "hola"; // sí\n', python: 'def sumar(x):\n    return x + 1\n', ruby: 'def saludo\n  puts "Hola"\nend\n', bash: '#!/bin/bash\necho "$HOME"\n', java: 'public class Main { int x = 1; }', scheme: '(define (square x) (* x x)) ; comment\n', smalltalk: "self print: 'hola'.", d: 'module sample; immutable int x = 7; // comment\n' };
    for (const [language, text] of Object.entries(samples)) {
      const output = tokenizeMarkdownSource(text, language);
      assert.equal(output.engine, ['scheme', 'smalltalk', 'd'].includes(language) ? 'rainbow' : 'prism', language);
      assert.equal(output.segments.map(part => part.text).join(''), text);
      assert(output.segments.some(part => part.types.length), language);
    }
    const hostile = '<script>alert(1)</script> &lt;x&gt; &#60; & text "quote"\r\n';
    for (const { id } of HIGHLIGHT_LANGUAGES) {
      const result = tokenizeMarkdownSource(hostile, id);
      assert.equal(result.segments.map(part => part.text).join(''), hostile, id);
      assert(result.segments.every(part => part.types.every(type => /^[a-z][a-z0-9-]{0,39}$/i.test(type))));
      assert(!Object.hasOwn(result, 'html'));
    }
    assert.equal(tokenizeMarkdownSource('x', '__proto__').engine, 'plain');
    for (const language of ['markdown', 'plain']) {
      const marked = tokenizeMarkdownSource('Antes ==texto importante== y ==otro== después.', language);
      assert.equal(marked.segments.map(part => part.text).join(''), 'Antes ==texto importante== y ==otro== después.');
      assert.equal(marked.segments.filter(part => part.types.includes('marked')).map(part => part.text).join(''), '==texto importante====otro==');
    }
    const codeMarks = tokenizeMarkdownSource('==sí==\n\n`==no==`\n\n```js\nconst x = "==no==";\n```\n', 'markdown');
    assert.equal(codeMarks.segments.filter(part => part.types.includes('marked')).map(part => part.text).join(''), '==sí==');
    assert(!tokenizeMarkdownSource('const x = "==no==";', 'javascript').segments.some(part => part.types.includes('marked')));
    assert(tokenizeMarkdownSource('==x== '.repeat(2002), 'plain').truncated);
    assert.deepEqual(tokenizeMarkdownSource('==x== ==y==', 'plain').segments.filter(part => part.types.includes('marked')).map(part => part.text), ['==x==', '==y==']);
    assert.equal(tokenizeMarkdownSource('x', 'unknown-language').engine, 'plain');
    assert.throws(() => tokenizeMarkdownSource('🔥'.repeat(262145), 'plain'), /1 MiB/);
    const large = 'const x = 1;\n'.repeat(5000);
    const bounded = tokenizeMarkdownSource(large, 'javascript');
    assert(bounded.segments.length <= 12000); assert(bounded.truncated);
    assert.equal(bounded.segments.map(part => part.text).join(''), large);

    const instances = [];
    global.Worker = class {
      constructor(url) { this.url = url; this.terminated = false; instances.push(this); }
      postMessage(message) { this.message = message; }
      terminate() { this.terminated = true; }
      reply(result) { this.onmessage({ data: { id: this.message.id, ...result } }); }
    };
    const valid = highlightSource('hello', 'javascript');
    assert.match(instances[0].url, /^\/components\/markdown\/markdown-highlight-worker\.js\?v=/);
    instances[0].reply({ engine: 'prism', segments: [{ text: 'hello', types: ['keyword'] }] });
    assert.equal((await valid).engine, 'prism'); assert(instances[0].terminated);
    const invalid = highlightSource('safe', 'javascript');
    instances.at(-1).reply({ engine: 'prism', segments: [{ text: '<script>', types: ['keyword'] }] });
    assert.equal((await invalid).engine, 'plain');
    const invalidClass = highlightSource('safe', 'javascript');
    instances.at(-1).reply({ engine: 'prism', segments: [{ text: 'safe', types: ['" onclick="x'] }] });
    assert.equal((await invalidClass).engine, 'plain');
    const controller = new AbortController(), aborted = highlightSource('x', 'javascript', { signal: controller.signal });
    controller.abort(); await assert.rejects(aborted, { name: 'AbortError' }); assert(instances.at(-1).terminated);
    const requests = [];
    for (let i = 0; i < 4; i++) requests.push(highlightSource('x', 'javascript').then(value => value, error => error));
    assert.equal((await requests[0]).name, 'AbortError');
    for (const worker of instances.slice(-3)) worker.reply({ engine: 'plain', segments: [{ text: 'x', types: [] }] });
    await Promise.all(requests);
    const timeout = highlightSource('x', 'javascript');
    assert.equal((await timeout).engine, 'plain'); assert(instances.at(-1).terminated);
    delete global.Worker;
    console.log('PASS: Prism and original Rainbow tokens, source identity/XSS, byte/token bounds, whitelisted languages and bounded/cancelled/timed-out Worker requests');
  } finally { await fs.rm(compiled, { force: true }); delete global.Worker; }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
