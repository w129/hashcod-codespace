// Actual welcome assets under a small CSP fixture; no React or platform backend is replaced.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');
const logo = process.env.HASHCOD_INTRO_LOGO || path.join(root, 'assets/intro/hashcod-logo.webp');
const names = ['Cal.com', 'Claude', 'GitHub', 'Cloudflare', 'Notion', 'OpenAI', 'Docker', 'Stripe', 'Dropbox', 'Slack', 'Supabase', 'Hugging Face', 'Figma', 'Zoom', 'Vercel', 'Asana', 'Google Meet', 'Paper', 'Firebase', 'Shopify', 'DeepSeek', 'Mistral AI', 'Railway', 'LinkedIn', 'Gemini', 'Perplexity', 'Twitter', 'Grok', 'Meta'];

async function main() {
  assert.ok(fs.existsSync(logo), 'Set HASHCOD_INTRO_LOGO to the existing white platform logo');
  const errors = [], requests = [];
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://fixture');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'self'");
    if (url.pathname === '/') {
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/components/platform-intro.css"></head><body${url.searchParams.has('locked') ? ' class="hpc-locked"' : ''}><script src="/components/platform-intro.js"></script><main id="platform"><button id="platformAction">Platform</button><div class="hpi-integration-card" id="outsideCard">Outside</div></main><aside inert id="alreadyInert">Preexisting lock</aside><footer id="d5PreviewPolicyFooter">Policy</footer></body></html>`);
      return;
    }
    const files = {
      '/components/platform-intro.js': path.join(root, 'components/platform-intro.js'),
      '/components/platform-intro.css': path.join(root, 'components/platform-intro.css'),
      '/components/platform-intro-integrations.js': path.join(root, 'components/platform-intro-integrations.js'),
      '/assets/intro/hashcod-logo.webp': logo,
    };
    const file = files[url.pathname];
    if (!file || !fs.existsSync(file)) { response.writeHead(404); response.end(); return; }
    response.setHeader('Content-Type', file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : 'image/webp');
    response.end(fs.readFileSync(file));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH && { executablePath: process.env.CHROMIUM_PATH }), args: ['--no-sandbox'] }).catch(error => { server.close(); throw error; });
  const page = await browser.newPage();
  await page.addInitScript(() => {
    window.__introVisibilityListeners = { added: 0, removed: 0 };
    const add = document.addEventListener.bind(document), remove = document.removeEventListener.bind(document);
    document.addEventListener = (type, ...args) => { if (type === 'visibilitychange') window.__introVisibilityListeners.added++; return add(type, ...args); };
    document.removeEventListener = (type, ...args) => { if (type === 'visibilitychange') window.__introVisibilityListeners.removed++; return remove(type, ...args); };
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => requests.push(request.url()));
  try {
    await page.goto(origin);
    assert.equal(await page.locator('#hashcodPlatformIntro').count(), 0, 'Automation still skips the welcome unless explicitly forced');
    for (const [width, height] of [[320, 568], [320, 480], [320, 400], [390, 844], [768, 1024], [1440, 900], [1920, 1080], [568, 320], [768, 520], [844, 390], [1280, 400]]) {
      await page.setViewportSize({ width, height });
      await page.goto(origin + '/?intro=1');
      await page.waitForSelector('.hpi-integration-card');
      await page.waitForTimeout(2200);
      const measurements = await page.evaluate(() => {
        const rect = node => { const b = node.getBoundingClientRect(); return { x: b.x, y: b.y, right: b.right, bottom: b.bottom, width: b.width, height: b.height }; };
        const welcome = document.getElementById('hashcodPlatformIntro');
        return {
          root: rect(welcome), stage: rect(welcome.querySelector('.hpi-stage')),
          logo: { ...rect(welcome.querySelector('.hpi-logo')), loaded: welcome.querySelector('.hpi-logo').naturalWidth > 0, filter: getComputedStyle(welcome.querySelector('.hpi-logo')).filter },
          button: { ...rect(document.getElementById('hashcodPlatformIntroEnter')), background: getComputedStyle(document.getElementById('hashcodPlatformIntroEnter')).backgroundColor, ink: getComputedStyle(document.getElementById('hashcodPlatformIntroEnter')).color },
          cards: [...welcome.querySelectorAll('[data-hpi-app]')].map(node => ({ name: node.dataset.hpiApp, ...rect(node), svg: node.querySelectorAll('svg').length })),
          background: getComputedStyle(welcome).backgroundColor, overflow: document.documentElement.scrollWidth > innerWidth,
          focused: document.activeElement.id, hidden: welcome.querySelector('.hpi-integrations').getAttribute('aria-hidden'),
          host: { display: getComputedStyle(document.getElementById('outsideCard')).display, border: getComputedStyle(document.getElementById('outsideCard')).borderTopWidth },
        };
      });
      assert.deepEqual(measurements.cards.map(card => card.name), names);
      assert.equal(measurements.background, 'rgb(255, 255, 255)');
      assert.equal(measurements.logo.filter, 'brightness(0)', 'The original transparent logo is rendered black');
      assert.equal(measurements.button.background, 'rgb(0, 0, 0)', 'The continue button is black');
      assert.equal(measurements.button.ink, 'rgb(255, 255, 255)', 'Its arrow stays visible against the black button');
      assert.equal(measurements.hidden, 'true', 'Decorative service marks stay out of the accessibility tree');
      assert.equal(measurements.focused, 'hashcodPlatformIntroEnter');
      assert.equal(measurements.overflow, false);
      assert.equal(measurements.root.width, width); assert.equal(measurements.root.height, height);
      assert.equal(measurements.stage.width, width); assert.equal(measurements.stage.height, height);
      assert.equal(measurements.logo.loaded, true);
      assert(measurements.logo.x >= 0 && measurements.logo.right <= width);
      assert(measurements.button.width >= 44 && measurements.button.right <= width && measurements.button.bottom <= height);
      assert.deepEqual(measurements.host, { display: 'block', border: '0px' }, 'Card CSS is scoped away from platform content');
      for (const card of measurements.cards) {
        assert.equal(card.svg, 1, card.name + ': original vector is present');
        assert(card.x >= 0 && card.y >= 0 && card.right <= width && card.bottom <= height, `${width}x${height}: ${card.name} stays visible`);
        const overlaps = other => card.x < other.right && card.right > other.x && card.y < other.bottom && card.bottom > other.y;
        assert(!overlaps(measurements.logo), `${width}x${height}: ${card.name} does not cover the logo`);
        assert(!overlaps(measurements.button), `${width}x${height}: ${card.name} does not cover the entry control`);
      }
      if (process.env.HASHCOD_INTRO_SCREENSHOTS && (width === 1440 || width === 390 || width === 320 || width === 844)) {
        fs.mkdirSync(process.env.HASHCOD_INTRO_SCREENSHOTS, { recursive: true });
        await page.screenshot({ path: path.join(process.env.HASHCOD_INTRO_SCREENSHOTS, `intro-${width}x${height}.png`) });
      }
    }
    const logoInk = await page.locator('.hpi-logo').evaluate(image => {
      const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d'); context.filter = getComputedStyle(image).filter; context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let opaque = 0, black = 0; for (let i = 0; i < pixels.length; i += 4) if (pixels[i + 3] > 240) { opaque++; if (pixels[i] < 5 && pixels[i + 1] < 5 && pixels[i + 2] < 5) black++; }
      return { opaque, black, cornerAlpha: pixels[3] };
    });
    assert(logoInk.opaque > 100 && logoInk.black / logoInk.opaque > .99, 'Rendered logo ink is black');
    assert.equal(logoInk.cornerAlpha, 0, 'The logo retains its transparent background');
    const palettes = await page.locator('[data-hpi-app]').evaluateAll(cards => Object.fromEntries(cards.map(card => [card.dataset.hpiApp,
      [...card.querySelectorAll('svg[fill], svg[stroke], svg [fill], svg [stroke], svg stop')].flatMap(node => node.localName === 'stop' ? [getComputedStyle(node).stopColor] : [getComputedStyle(node).fill, getComputedStyle(node).stroke]),
    ])));
    const expected = {
      'Docker': ['#019BC6'], 'Supabase': ['#3ECF8E', '#249361'],
      'Hugging Face': ['#FF9D0B', '#FFD21E', '#FF323D', '#3A3B45'], 'DeepSeek': ['#4D6BFE'],
      'Mistral AI': ['#FFD700', '#FFAF00', '#FF8205', '#FA500F', '#E10500'], 'Perplexity': ['#22B8CD'], 'Meta': ['#0082FB'],
      'Claude': ['#D97757'], 'Gemini': ['#3186FF', '#08B962', '#F94543', '#FABC12'],
      'Cloudflare': ['#F4811F', '#FAAD3F'], 'Stripe': ['#533afd'], 'Dropbox': ['#0061FE', '#F7F5F2'],
      'Slack': ['#36c5f0', '#2eb67d', '#ecb22e', '#e01e5a'],
      'Figma': ['#0ACF83', '#A259FF', '#F24E1E', '#FF7262', '#1ABCFE'],
      'Zoom': ['#0845BF', '#0B5CFF', '#4F90EE'], 'Asana': ['#F06A6A'],
      'Google Meet': ['#00832D', '#0066DA', '#E94235', '#2684FC', '#00AC47', '#FFBA00'],
      'Paper': ['#81ADEC'], 'Firebase': ['#FF9100', '#FFC400', '#DD2C00'],
      'Shopify': ['#95BF46', '#5E8E3E', '#FFFFFF'], 'LinkedIn': ['#0A66C2'], 'Twitter': ['#55acee'],
    };
    for (const [brand, colors] of Object.entries(expected)) for (const hex of colors) {
      const rgb = 'rgb(' + [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16)).join(', ') + ')';
      assert(palettes[brand].includes(rgb), brand + ': original supplied color ' + hex + ' is rendered');
    }
    for (const brand of ['Cal.com', 'Notion', 'Vercel', 'Railway', 'OpenAI', 'Grok', 'GitHub']) assert(palettes[brand].includes('rgb(0, 0, 0)'), brand + ': monochrome mark stays readable on white');
    assert(palettes.Zoom.includes('rgb(255, 255, 255)'), 'Zoom keeps its original white letter on blue');
    assert.equal(await page.locator('[data-hpi-app="Zoom"] linearGradient stop').count(), 9, 'The original Zoom gradient is retained');
    assert(await page.locator('[data-hpi-app="Zoom"] svg').evaluate(svg => {
      const reference = svg.querySelector('path[fill^="url("]')?.getAttribute('fill')?.match(/^url\(#([^)]+)\)$/)?.[1];
      return reference && svg.contains(document.getElementById(reference));
    }), 'The restored gradient resolves to its scoped SVG definition');
    assert.equal(await page.locator('[data-hpi-app="Gemini"] linearGradient').count(), 3, 'Gemini keeps its multicolor gradients');
    assert.equal(await page.locator('[data-hpi-app="Meta"] linearGradient').count(), 13, 'Meta keeps its original gradients');
    assert.equal(await page.locator('[data-hpi-app="Supabase"] linearGradient').count(), 2, 'Supabase keeps its original gradients');
    assert(await page.locator('.hpi-integrations').evaluate(field => {
      const ids = [...field.querySelectorAll('[id]')].map(node => node.id);
      const refs = [...field.querySelectorAll('[fill^="url("]')];
      return new Set(ids).size === ids.length && refs.every(node => {
        const id = node.getAttribute('fill').match(/^url\(#([^)]+)\)$/)?.[1];
        return id && node.closest('svg').contains(document.getElementById(id));
      });
    }), 'All brand gradients have unique local definitions');
    assert(requests.every(url => url.startsWith(origin + '/')), 'Brand cards load entirely from the local runtime');
    const movement = await page.locator('.hpi-integration-motion').first().evaluate(node => getComputedStyle(node).transform);
    await page.waitForTimeout(350);
    assert.notEqual(await page.locator('.hpi-integration-motion').first().evaluate(node => getComputedStyle(node).transform), movement, 'The decorative cards keep moving after their entrance');
    assert.equal(await page.locator('.hpi canvas').count(), 0, 'The old WebGL canvas is gone');
    assert.equal(requests.some(url => url.includes('platform-intro-terrain')), false, 'No old terrain renderer is downloaded');
    assert.equal(await page.locator('.hpi-integrations button, .hpi-integrations a').count(), 0, 'Decorative services add no new actions');

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(origin + '/?intro=1');
    await page.waitForSelector('.hpi-integration-card');
    assert.deepEqual(await page.locator('.hpi-integration-card, .hpi-integration-motion').evaluateAll(nodes => [...new Set(nodes.map(node => getComputedStyle(node).animationName))]), ['none'], 'Reduced motion shows the same static SVG composition');
    await page.emulateMedia({ reducedMotion: 'no-preference' });

    await page.goto(origin + '/?intro=1');
    await page.waitForSelector('.hpi-integrations');
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange')); });
    assert.equal(await page.locator('.hpi-integration-motion').first().evaluate(node => getComputedStyle(node).animationPlayState), 'paused', 'Hidden tabs pause animation work');
    await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
    assert.equal(await page.locator('.hpi-integration-motion').first().evaluate(node => getComputedStyle(node).animationPlayState), 'running');
    assert.equal(await page.locator('#platform').evaluate(node => node.inert), true);
    const done = page.evaluate(() => new Promise(resolve => window.addEventListener('hashcod:platform-intro-done', () => resolve(true), { once: true })));
    await page.keyboard.press('Enter');
    assert.equal(await done, true);
    assert.equal(await page.locator('#hashcodPlatformIntro').count(), 0);
    assert.equal(await page.locator('#platform').evaluate(node => node.inert), false);
    assert.equal(await page.locator('#alreadyInert').evaluate(node => node.inert), true, 'Existing platform locks are preserved');
    assert.deepEqual(await page.evaluate(() => window.__introVisibilityListeners), { added: 1, removed: 1 }, 'Exiting stops the decorative module and releases its listener');
    assert.equal(await page.evaluate(() => document.documentElement.style.overflow + document.body.style.overflow), '');

    await page.goto(origin + '/?intro=1&locked=1');
    await page.locator('#hashcodPlatformIntroEnter').click();
    await page.waitForSelector('#hashcodPlatformIntro', { state: 'detached' });
    assert.equal(await page.locator('#platform').evaluate(node => node.inert && node.dataset.hpcInert === '1'), true, 'Entry does not bypass policy consent');
    assert.equal(await page.locator('#d5PreviewPolicyFooter').evaluate(node => node.inert), false);

    await page.route('**/platform-intro-integrations.js?*', route => route.abort());
    await page.goto(origin + '/?intro=1');
    await page.locator('#hashcodPlatformIntroEnter').click();
    await page.waitForSelector('#hashcodPlatformIntro', { state: 'detached' });
    assert.equal(await page.locator('#platform').evaluate(node => node.inert), false, 'A missing decorative module never blocks entry');
    assert.deepEqual(errors, []);
    console.log('PASS: white welcome, black Hashcod logo/button, original brand colors and Zoom gradient, responsive bounds, unchanged animation, visibility cleanup, policy locks, keyboard entry and missing-module fallback.');
  } finally {
    await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
