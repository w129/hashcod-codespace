const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

(async () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../center-empty-state-build/open-design-session.js'), 'utf8');
  const { openDesignSession } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  const url = 'https://design.example.com';
  const src = `/apps/open-design/?origin=${encodeURIComponent(url)}`;
  const valid = { ok: true, configured: true, url, src };
  assert.deepEqual(openDesignSession(valid, 'https://hashcod.example.com'), { url, src });
  assert.deepEqual(openDesignSession(valid, 'http://127.0.0.1:8787'), { url, src });
  for (const patch of [
    { ok: false }, { configured: false }, { url: null }, { url: 'bad' },
    { url: 'http://design.example.com' }, { url: 'https://name:secret@design.example.com' },
    { url: `${url}/` }, { url: `${url}/projects` }, { url: `${url}?key=secret` },
    { src: url }, { src: '//evil.example/apps/open-design/' }, { src: '/apps/opencode/' },
    { src: `${src}&extra=1` }, { src: `${src}&origin=${encodeURIComponent(url)}` },
    { src: `${src}#javascript:x` }, { src: `/apps/open-design/?origin=${encodeURIComponent('https://other.example.com')}` },
  ]) assert.throws(() => openDesignSession({ ...valid, ...patch }, 'https://hashcod.example.com'), /sesión segura/);
  assert.throws(() => openDesignSession(null, 'https://hashcod.example.com'), /sesión segura/);
  const panel = fs.readFileSync(path.resolve(__dirname, '../../center-empty-state-build/ToolbookPanel.jsx'), 'utf8');
  const entries = [...panel.matchAll(/^  '([1-4]-[1-4])': \{ label:/gm)].map(match => match[1]);
  assert.equal(entries.length, 13);
  assert.equal(entries[12], '4-1');
  assert.ok(panel.includes("'4-1': { label: 'OpenDesign', Icon: OpenDesignIcon, event: 'hashcod:open-design-open' }"));
  console.log('OpenDesign session safety, desktop URL and circle 13 checks passed.');
})().catch(error => { console.error(error); process.exit(1); });
