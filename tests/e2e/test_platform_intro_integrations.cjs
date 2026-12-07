// Actual welcome assets under a small CSP fixture; no React or platform backend is replaced.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');
const logo = process.env.HASHCOD_INTRO_LOGO || path.join(root, 'assets/intro/hashcod-logo.webp');
async function main() {
  assert.ok(fs.existsSync(logo), 'Set HASHCOD_INTRO_LOGO to the existing white platform logo');
  const errors = [], requests = [];
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://fixture');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'self'");
    if (url.pathname === '/') {
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      const releaseJson = url.searchParams.has('release')
        ? '<script id="hashcodRelease" type="application/json">{"version":"200.50.1","channel":"stable","publishedAt":"2026-12-06T18:00:00Z","history":[{"version":"200.50.1","title":"Liquid Glass","publishedAt":"2026-12-06T18:00:00Z","changes":["Efecto Liquid Glass en barra superior."]}]}</script>'
        : '';
      response.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/components/platform-intro.css"></head><body${url.searchParams.has('locked') ? ' class="hpc-locked"' : ''}>${releaseJson}<script src="/components/platform-intro.js"></script><main id="platform"><button id="platformAction">Platform</button><div class="hpi-integration-card" id="outsideCard">Outside</div></main><aside inert id="alreadyInert">Preexisting lock</aside><footer id="d5PreviewPolicyFooter">Policy</footer></body></html>`);
      return;
    }
    const files = {
      '/components/platform-intro.js': path.join(root, 'components/platform-intro.js'),
      '/components/platform-intro.css': path.join(root, 'components/platform-intro.css'),
      '/components/platform-intro-map.mjs': path.join(root, 'components/platform-intro-map.mjs'),
      '/components/platform-intro-map-data.mjs': path.join(root, 'components/platform-intro-map-data.mjs'),
      '/assets/intro/hashcod-logo.webp': logo,
      '/assets/intro/tree-branch-left.webp': path.join(root, 'assets/intro/tree-branch-left.webp'),
      '/assets/intro/tree-branch-right.webp': path.join(root, 'assets/intro/tree-branch-right.webp'),
      '/favicon.svg': path.join(root, 'favicon.svg'),
    };
    let file = files[url.pathname];
    if (!file && /^\/assets\/intro\/ai\/[a-z0-9-]+\.svg$/.test(url.pathname)) {
      file = path.join(root, url.pathname.slice(1));
    }
    if (!file || !fs.existsSync(file)) { response.writeHead(404); response.end(); return; }
    response.setHeader('Content-Type', /\.m?js$/.test(file) ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.svg') ? 'image/svg+xml' : 'image/webp');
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
      await page.waitForSelector('.hpi-world');
      await page.waitForFunction(() => [...document.querySelectorAll('.hpi-tree')].every(img => img.complete && img.naturalWidth > 0));
      const measurements = await page.evaluate(() => {
        const rect = node => { const b = node.getBoundingClientRect(); return { x: b.x, y: b.y, right: b.right, bottom: b.bottom, width: b.width, height: b.height }; };
        const welcome = document.getElementById('hashcodPlatformIntro');
        const leftTree = welcome.querySelector('.hpi-tree--left');
        const rightTree = welcome.querySelector('.hpi-tree--right');
        return {
          root: rect(welcome), stage: rect(welcome.querySelector('.hpi-stage')),
          logo: { ...rect(welcome.querySelector('.hpi-logo')), loaded: welcome.querySelector('.hpi-logo').naturalWidth > 0, filter: getComputedStyle(welcome.querySelector('.hpi-logo')).filter },
          button: { ...rect(document.getElementById('hashcodPlatformIntroEnter')), background: getComputedStyle(document.getElementById('hashcodPlatformIntroEnter')).backgroundColor, ink: getComputedStyle(document.getElementById('hashcodPlatformIntroEnter')).color },
          backdrop: { exists: !!welcome.querySelector('.hpi-backdrop-svg'), pointerEvents: getComputedStyle(welcome.querySelector('.hpi-backdrop')).pointerEvents },
          trees: {
            ariaHidden: welcome.querySelector('.hpi-trees')?.getAttribute('aria-hidden'),
            pointerEvents: getComputedStyle(welcome.querySelector('.hpi-trees')).pointerEvents,
            leftLoaded: !!leftTree && leftTree.naturalWidth > 0 && rect(leftTree).width > 0,
            rightLoaded: !!rightTree && rightTree.naturalWidth > 0 && rect(rightTree).width > 0,
          },
          map: rect(welcome.querySelector('.hpi-world')), title: welcome.querySelector('.hpi-map-title').textContent,
          background: getComputedStyle(welcome).backgroundColor, overflow: document.documentElement.scrollWidth > innerWidth,
          focused: document.activeElement.id,
          host: { display: getComputedStyle(document.getElementById('outsideCard')).display, border: getComputedStyle(document.getElementById('outsideCard')).borderTopWidth },
        };
      });
      assert.equal(measurements.title, 'Tokenization');
      assert.equal(measurements.background, 'rgb(247, 247, 247)', 'Charcoal Black alabaster base canvas');
      assert.equal(measurements.backdrop.exists, true, 'Charcoal Black SVG backdrop is rendered');
      assert.equal(measurements.backdrop.pointerEvents, 'none');
      assert.equal(measurements.trees.ariaHidden, 'true');
      assert.equal(measurements.trees.pointerEvents, 'none');
      assert.equal(measurements.trees.leftLoaded, true, 'Left black-leaf tree branch loads cleanly');
      assert.equal(measurements.trees.rightLoaded, true, 'Right black-leaf tree branch loads cleanly');
      assert.equal(measurements.logo.filter, 'brightness(0)', 'The original transparent logo is rendered black');
      assert.equal(measurements.button.background, 'rgb(0, 0, 0)', 'The continue button is black');
      assert.equal(measurements.button.ink, 'rgb(255, 255, 255)', 'Its arrow stays visible against the black button');
      assert.equal(measurements.focused, 'hashcodPlatformIntroEnter');
      assert.equal(measurements.overflow, false);
      assert.equal(measurements.root.width, width); assert.equal(measurements.root.height, height);
      assert.equal(measurements.stage.width, width); assert.equal(measurements.stage.height, height);
      assert.equal(measurements.logo.loaded, true);
      assert(measurements.logo.x >= 0 && measurements.logo.right <= width);
      assert(measurements.button.width >= 44 && measurements.button.right <= width && measurements.button.bottom <= height);
      assert.deepEqual(measurements.host, { display: 'block', border: '0px' }, 'Card CSS is scoped away from platform content');
      assert.equal(measurements.map.width, width, 'The map spans the viewport width');
      assert(measurements.map.height >= height * .65 && measurements.map.bottom <= height);
      assert.equal(await page.locator('.hpi-world-marker').count(), 10);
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
    assert(requests.every(url => url.startsWith(origin + '/')), 'Map and flags load locally');

    // Liquid Glass topbar: SVG displacement filter, backdrop-filter refraction, pointer glint, and press wave ripple.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(origin + '/?intro=1&release=1');
    await page.waitForSelector('#hashcodReleaseBadge');
    const lgCheck = await page.evaluate(() => {
      const filter = document.getElementById('hpiLiquidGlassFilter');
      const ticker = document.querySelector('.hpi-ticker');
      const badge = document.getElementById('hashcodReleaseBadge');
      const card = document.getElementById('hashcodReleaseCard');
      const bf = el => getComputedStyle(el).backdropFilter || getComputedStyle(el).webkitBackdropFilter || '';
      return {
        hasFilter: !!filter && !!filter.querySelector('feDisplacementMap'),
        tickerBf: bf(ticker),
        badgeBf: bf(badge),
        cardBf: bf(card),
        greenColor: getComputedStyle(document.querySelector('.hpi-ticker-change')).color,
      };
    });
    assert.equal(lgCheck.hasFilter, true, 'SVG Liquid Glass displacement filter is mounted');
    assert(lgCheck.tickerBf.includes('blur('), 'Ticker uses Liquid Glass backdrop-filter');
    assert(lgCheck.badgeBf.includes('blur('), 'Release badge uses Liquid Glass backdrop-filter');
    assert(lgCheck.cardBf.includes('blur('), 'Release card uses Liquid Glass backdrop-filter');
    assert.equal(lgCheck.greenColor, 'rgb(22, 163, 74)', 'Semantic green ticker delta is preserved');
    const badgeBox = await page.locator('#hashcodReleaseBadge').boundingBox();
    await page.mouse.move(badgeBox.x + badgeBox.width * 0.75, badgeBox.y + badgeBox.height * 0.4);
    assert.notEqual(await page.locator('#hashcodReleaseBadge').evaluate(el => el.style.getPropertyValue('--lg-x')), '', 'Pointer glint tracks cursor across Liquid Glass');
    await page.mouse.down();
    assert.equal(await page.locator('#hashcodReleaseBadge').evaluate(el => el.classList.contains('is-rippling')), true, 'Pressing release badge triggers refractive release ripple');
    await page.mouse.up();

    const codes = ['do', 'us', 'jp', 'kr', 'ae', 'in', 'ma', 'co', 'ar', 'cl'];
    await page.clock.install();
    await page.goto(origin + '/?intro=1');
    await page.waitForSelector('.hpi-world');
    for (const [i, code] of codes.entries()) {
      assert.equal(await page.locator('.hpi-stage').getAttribute('data-active-country'), code);
      assert.equal(await page.locator('.hpi-world-marker.is-visited').count(), i + 1);
      if (i < codes.length - 1) await page.clock.runFor(1800);
    }
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(origin + '/?intro=1');
    await page.waitForSelector('.hpi-world');
    await page.clock.runFor(5000);
    assert.equal(await page.locator('.hpi-stage').getAttribute('data-active-country'), 'do');
    assert.equal(await page.locator('.hpi-world-marker.is-visited').count(), 10);
    assert.deepEqual(
      await page.evaluate(() => [...document.querySelectorAll('.hpi-tree')].map(el => getComputedStyle(el).animationName)),
      ['none', 'none'],
      'Decorative tree sway stops under reduced motion'
    );
    await page.locator('[data-country="do"]').focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('.hpi-world-badge span').textContent(), 'Estados Unidos');
    await page.locator('[data-country="jp"]').click();
    assert.equal(await page.locator('.hpi-world-badge span').textContent(), 'Japón');
    assert.equal(await page.locator('.hpi-world-badge img').evaluate(img => img.complete && img.naturalWidth > 0), true);
    await page.locator('#hashcodPlatformIntroEnter').focus();
    assert.equal(await page.locator('#platform').evaluate(node => node.inert), true);
    const done = page.evaluate(() => new Promise(resolve => window.addEventListener('hashcod:platform-intro-done', () => resolve(true), { once: true })));
    await page.keyboard.press('Enter');
    await page.clock.runFor(850);
    assert.equal(await done, true);
    assert.equal(await page.locator('#hashcodPlatformIntro').count(), 0);
    assert.equal(await page.locator('#platform').evaluate(node => node.inert), false);
    assert.equal(await page.locator('#alreadyInert').evaluate(node => node.inert), true, 'Existing platform locks are preserved');
    assert.deepEqual(await page.evaluate(() => window.__introVisibilityListeners), { added: 1, removed: 1 }, 'Exiting stops the decorative module and releases its listener');
    assert.equal(await page.evaluate(() => document.documentElement.style.overflow + document.body.style.overflow), '');

    await page.goto(origin + '/?intro=1&locked=1');
    await page.locator('#hashcodPlatformIntroEnter').click();
    await page.clock.runFor(850);
    await page.waitForSelector('#hashcodPlatformIntro', { state: 'detached' });
    assert.equal(await page.locator('#platform').evaluate(node => node.inert && node.dataset.hpcInert === '1'), true, 'Entry does not bypass policy consent');
    assert.equal(await page.locator('#d5PreviewPolicyFooter').evaluate(node => node.inert), false);

    // The visitor DitherField landing mount must never become inert, and the first
    // page must NEVER auto-dismiss until #hashcodPlatformIntroEnter is pressed.
    await page.goto(origin + '/?intro=1&locked=1');
    await page.evaluate(() => {
      const mount = document.createElement('div');
      mount.id = 'hashcodLandingMount';
      mount.innerHTML = '<button id="testPublicLandingAction" type="button">Sign in</button>';
      document.body.appendChild(mount);
    });
    assert.equal(await page.locator('#hashcodLandingMount').evaluate(node => node.inert), false,
      'First-page welcome must never inert the public landing mount');
    await page.evaluate(() => window.dispatchEvent(new Event('hashcod:landing-visible')));
    assert.equal(await page.locator('#hashcodPlatformIntro').count(), 1,
      'Visitor landing event must never auto-dismiss the first page before its button is pressed');
    const entered = page.evaluate(() => new Promise(resolve => window.addEventListener('hashcod:platform-intro-enter', () => resolve(true), { once: true })));
    await page.locator('#hashcodPlatformIntroEnter').click();
    assert.equal(await entered, true, 'Pressing the first-page button announces hashcod:platform-intro-enter');
    await page.clock.runFor(850);
    await page.waitForSelector('#hashcodPlatformIntro', { state: 'detached' });
    assert.equal(await page.locator('#hashcodLandingMount').evaluate(node => node.inert), false);
    assert.equal(await page.locator('#platform').evaluate(node => node.inert), true,
      'The mandatory policy lock remains enforced on the workspace');
    assert.equal(await page.locator('#d5PreviewPolicyFooter').evaluate(node => node.inert), false,
      'Consent controls remain accessible');

    // Reloading after dismissing must show the first page again (and reset hashcodLandingDone),
    // except during an explicit post-login hashcodAuthTransitionReload.
    {
      const realContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await realContext.addInitScript(() => {
        Object.defineProperty(navigator, 'webdriver', { get: () => false, configurable: true });
      });
      const realPage = await realContext.newPage();
      await realPage.goto(origin + '/');
      assert.equal(await realPage.locator('#hashcodPlatformIntro').count(), 1, 'First page shows on initial entry');
      await realPage.locator('#hashcodPlatformIntroEnter').click();
      await realPage.waitForSelector('#hashcodPlatformIntro', { state: 'detached' });
      await realPage.evaluate(() => sessionStorage.setItem('hashcodLandingDone', '1'));
      await realPage.reload();
      assert.equal(await realPage.locator('#hashcodPlatformIntro').count(), 1, 'First page shows again on reload');
      assert.equal(await realPage.evaluate(() => sessionStorage.getItem('hashcodLandingDone')), null, 'Reload resets visitor second-page dismissal');
      await realPage.locator('#hashcodPlatformIntroEnter').click();
      await realPage.waitForSelector('#hashcodPlatformIntro', { state: 'detached' });
      await realPage.evaluate(() => sessionStorage.setItem('hashcodAuthTransitionReload', '1'));
      await realPage.reload();
      assert.equal(await realPage.locator('#hashcodPlatformIntro').count(), 0, 'Post-login transition reload skips first page once');
      await realPage.reload();
      assert.equal(await realPage.locator('#hashcodPlatformIntro').count(), 1, 'Subsequent user reload shows first page again');
      await realContext.close();
    }

    await page.route('**/platform-intro-map.mjs?*', route => route.abort());
    await page.goto(origin + '/?intro=1');
    await page.locator('#hashcodPlatformIntroEnter').click();
    await page.clock.runFor(850);
    await page.waitForSelector('#hashcodPlatformIntro', { state: 'detached' });
    assert.equal(await page.locator('#platform').evaluate(node => node.inert), false, 'A missing decorative module never blocks entry');
    assert.deepEqual(errors, []);
    console.log('PASS: full-viewport Tokenization map, country order, keyboard selection, reduced motion, keyboard entry, policy locks and missing-module fallback.');
  } finally {
    await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
