// Tortoise button (Grey Walter) next to the constancias tool: lighter with use, burst retreat, obstacle flinch, popover, persistence.
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { JSDOM } = require('jsdom');
const root = path.resolve(__dirname, '../..'), build = path.join(root, 'center-empty-state-build');
const esbuild = require(path.join(build, 'node_modules/esbuild'));
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(check, what) { for (let i = 0; i < 200; i++) { try { if (check()) return; } catch {} await wait(10); } throw Error('Timed out waiting for ' + what); }

(async () => {
  // placement: the Tortoise is rendered immediately after the constancias trigger, in the same row
  const entry = fs.readFileSync(path.join(build, 'entry.jsx'), 'utf8');
  assert(/id="d5SealTrigger"[\s\S]{0,700}<SealIcon \/>\s*(?:\{sealUnseen[^\n]*\}\s*)?<\/button>\s*(?:<button\s+id="d5CloudroomTrigger"[\s\S]{0,600}?<CloudroomIcon \/>\s*<\/button>\s*)?(?:<button\s+id=\"d5UbuntuTrigger\"[\s\S]{0,600}?<UbuntuIcon \/>\s*<\/button>\s*)?(?:<button\s+id=\"d5MailflareTrigger\"[\s\S]{0,600}?<MailflareIcon \/>\s*<\/button>\s*)?(?:<button\s+id=\"d5SherlockTrigger\"[\s\S]{0,600}?<SherlockIcon \/>\s*<\/button>\s*)?(?:<button\s+id=\"d5CloudServicesTrigger\"[^\n]{0,600}?<CloudServicesIcon \/><\/button>\s*)?<TortoiseButton \/>\s*<\/div>/.test(entry), 'Tortoise button closes the constancias row (after Constancias and its Cloudroom and Ubuntu neighbours)');
  assert(fs.readFileSync(path.join(build, 'TortoiseIcon.jsx'), 'utf8').includes('M0.989,8.103c0.084'), 'uses the supplied icon');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tortoise-ui-'));
  fs.writeFileSync(path.join(dir, 'entry.jsx'), `import React from 'react'; import { createRoot } from 'react-dom/client';
    import TortoiseButton from ${JSON.stringify(path.join(build, 'TortoiseButton.jsx'))};
    window.mountTortoise = el => createRoot(el).render(<TortoiseButton />);`);
  esbuild.buildSync({ entryPoints: [path.join(dir, 'entry.jsx')], bundle: true, format: 'iife', outfile: path.join(dir, 'out.js'), loader: { '.css': 'empty' }, nodePaths: [path.join(build, 'node_modules')],
    define: { 'process.env.NODE_ENV': '"production"' }, jsx: 'automatic', logLevel: 'error' });
  const code = fs.readFileSync(path.join(dir, 'out.js'), 'utf8');
  const KEY = 'hashcod-tortoise-v1';
  function page(saved) {
    const dom = new JSDOM('<body><div class="hashcod-forms-row"><button id="d5SealTrigger">Constancias</button><span id="slot"></span></div></body>', { url: 'http://localhost/', runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window; let clock = saved ? (JSON.parse(saved).at || 0) + 1000 : 1_700_000_000_000; w.Date.now = () => clock; w.__advance = ms => { clock += ms; };
    w.Element.prototype.getBoundingClientRect = () => ({ left: 100, top: 20, width: 34, height: 34, bottom: 54 });
    if (saved) w.localStorage.setItem(KEY, saved);
    w.eval(code); w.mountTortoise(w.document.getElementById('slot')); return w;
  }
  const lightness = w => {                         // the style may be serialised as hsl() or rgb(): normalise to a 0–100 grey level
    const bg = w.document.querySelector('#d5TortoiseTrigger').style.background, hsl = /hsl\(0 0% ([\d.]+)%\)/.exec(bg), rgb = /rgb\((\d+), (\d+), (\d+)\)/.exec(bg);
    return hsl ? Number(hsl[1]) : Number(rgb[1]) / 255 * 100;
  };
  const mode = w => w.document.querySelector('#d5TortoiseTrigger').dataset.mode;
  const fire = (w, name) => w.dispatchEvent(new w.CustomEvent(name));

  const w = page();
  await until(() => w.document.querySelector('#d5TortoiseTrigger'), 'button'); await wait(100);       // effects (listeners) attach after the first render
  const btn = () => w.document.querySelector('#d5TortoiseTrigger');
  assert(btn().classList.contains('hashcod-file-vault-trigger') && btn().classList.contains('hashcod-tortoise'), 'same button family as its neighbours');
  const caption = w.document.querySelector('.htw-caption'); assert(caption && caption.textContent === 'The more I degrade, the worse I get.' && caption.getAttribute('lang') === 'en', 'small English caption'); assert(btn().compareDocumentPosition(caption) & w.Node.DOCUMENT_POSITION_FOLLOWING, 'the caption is below the button (after it in the same slot)'); assert.equal(caption.parentElement, btn().parentElement);
  assert(btn().querySelector('svg path'), 'icon present'); assert.equal(mode(w), 'seek', 'idle: scanning'); assert.equal(btn().style.color, 'rgb(250, 250, 250)', 'dark face, light icon');
  const first = lightness(w); assert(first < 10, 'a new tortoise is dark: ' + first); assert.match(btn().getAttribute('aria-label'), /carga 0 %/);

  // normal use (a tool opened every few seconds) makes it lighter and lighter
  const seen = [];
  for (let i = 1; i <= 120; i++) { w.__advance(5000); fire(w, ['hashcod:pi-open', 'hashcod:bash-open', 'hashcod:drawdb-open', 'hashcod:platform-entered'][i % 4]); if ([5, 30, 60, 120].includes(i)) { const floor = seen.length ? seen[seen.length - 1] : first; await until(() => lightness(w) > floor, 'lighter face'); await wait(60); seen.push(lightness(w)); } }
  assert(seen.every((v, i) => i === 0 || v > seen[i - 1]), 'lighter with every stretch of use: ' + seen.join(' < ')); assert(seen[0] > first); assert(seen[3] > 70, 'after 120 interactions it is mostly light: ' + seen[3]);
  assert.equal(btn().style.color, 'rgb(10, 10, 10)', 'icon turns dark once the face is light (like the other buttons)');
  await until(() => /carga \d+ %/.test(btn().getAttribute('aria-label')), 'label'); assert.equal(mode(w), 'approach', 'recent moderate use: approaching the light');
  const saved = JSON.parse(w.localStorage.getItem(KEY)); await wait(2100); const stored = JSON.parse(w.localStorage.getItem(KEY)); assert(stored.charge > 0.5 && stored.v === 1 && stored.events > 50, 'state persisted in this browser only');

  // a burst of clicks is "too much light": it retreats and barely charges
  const beforeBurst = lightness(w); const chargeBefore = JSON.parse(w.localStorage.getItem(KEY)).charge;
  w.__advance(60000); await wait(40);
  for (let i = 0; i < 40; i++) { w.__advance(30); fire(w, 'hashcod:pi-open'); }
  await wait(1100); assert.equal(mode(w), 'retreat'); assert(lightness(w) - beforeBurst < 2, 'a burst does not make it lighter'); void chargeBefore;
  // blocked path: obstacle reflex
  fire(w, 'hashcod:storage-locked'); await wait(1100); assert.equal(mode(w), 'obstacle');
  // popover
  btn().click(); await until(() => w.document.querySelector('.htw-pop'), 'popover');
  const pop = w.document.querySelector('.htw-pop').textContent; assert.match(pop, /Machina Speculatrix/); assert.match(pop, /Esquivando un obstáculo/); assert.match(pop, /interacciones contadas/); assert(w.document.querySelector('.htw-bar[role=progressbar]'));
  assert.equal(btn().getAttribute('aria-expanded'), 'true');
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await until(() => !w.document.querySelector('.htw-pop'), 'popover closed');

  // a new visit restores the charge (and the light has faded: exploring again)
  const raw = w.localStorage.getItem(KEY), reached = lightness(w);
  const again = page(raw); await until(() => again.document.querySelector('#d5TortoiseTrigger'), 'restored button'); await wait(100);
  assert(Math.abs(lightness(again) - reached) < 3, 'the battery survives a reload'); 
  again.__advance(10 * 60 * 1000); await wait(1100); assert.equal(mode(again), 'seek', 'after a long pause the scanning eye is back');
  // broken storage never breaks the button
  const broken = page('{"v":1,"charge":"oops","at":1}'); await until(() => broken.document.querySelector('#d5TortoiseTrigger'), 'fresh button'); assert(lightness(broken) < 10);
  console.log('Tortoise button: placed after Constancias, lighter with use, burst retreat, obstacle flinch, popover, persistence and fault tolerance OK');
})().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
