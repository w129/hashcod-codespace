'use strict';

const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {execFileSync}=require('node:child_process');
const path=require('node:path');

const target=process.env.HASHCOD_FIRST_SCREEN_URL||'http://127.0.0.1:8097/';

// Poll through the isolated automation world without unsafe-eval under CSP.
async function waitFor(page,predicate,arg,options){
  if(arg&&typeof arg==='object'&&'timeout' in arg){options=arg;arg=undefined;}
  const deadline=Date.now()+(options?.timeout||15000);
  while(Date.now()<deadline){if(await page.evaluate(predicate,arg))return;await page.waitForTimeout(50);}
  throw new Error('Timed out waiting for browser state: '+predicate.toString());
}


(async()=>{
  const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH&&{executablePath:process.env.CHROMIUM_PATH})});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  // Ordinary UI checks run after a legitimate local server-issued period.
  // Dedicated period/security suites test selection, renewal and forged cookies.
  const localUrl=new URL(target);
  if(['127.0.0.1','localhost'].includes(localUrl.hostname)){
    const expiry=Math.floor(Date.now()/1000)+86400;
    const payload={kind:'platform-period-v1',host:localUrl.host,state:'active',subscription:{tier:'pro',expiresAt:Math.floor(Date.now()/1000)+864000},days:10,expiresAt:expiry,proExpiresAt:expiry,token:'first-screen-test-period'};
    const cookie=execFileSync(process.env.PHP_BIN||'php',['-r',"require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));",JSON.stringify(payload)],{cwd:path.resolve(__dirname,'../..'),encoding:'utf8'}).trim();
    await page.context().addCookies([{name:'hashcod_platform_period_v1',value:cookie,url:localUrl.origin,httpOnly:true,sameSite:'Strict'}]);
    const consentPayload={kind:'policy-consent-v1',host:localUrl.host,version:'2026.12.03-1',receipt:'0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f',acceptedAt:Math.floor(Date.now()/1000)};
    const consentCookie=execFileSync(process.env.PHP_BIN||'php',['-r',"require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));",JSON.stringify(consentPayload)],{cwd:path.resolve(__dirname,'../..'),encoding:'utf8'}).trim();
    await page.context().addCookies([{name:'hashcod_policy_consent_v1',value:consentCookie,url:localUrl.origin,httpOnly:true,sameSite:'Strict'}]);
    await page.route('**/api/platform-period',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,state:'active',subscription:{tier:'pro',expiresAt:Math.floor(Date.now()/1000)+864000},days:10,expiresAt:expiry,serverNow:Math.floor(Date.now()/1000)})}));
    await page.route('**/api/hashcod-shared-*',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,files:[],state:{},text:'',updatedAt:0})}));
  }
  const componentErrors = [];
  page.on('pageerror', error => componentErrors.push(error.message));
  const W = 1672, H = 941, BOX = { x: 1553, y: 704, w: 93, h: 93 }; // the button drawn in the picture
  const near = (a, b, tol, msg) => assert(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);
  // Without ?intro=1 automated browsers skip the welcome, so every other suite keeps testing the platform.
  await page.goto(target, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#d5CenterEmptyStateAction', { timeout: 20000 });
  assert.equal(await page.locator('#hashcodPlatformIntro').count(), 0, 'webdriver sessions skip the welcome');
  for (const [vw, vh] of [[1440, 900], [1920, 1080], [2560, 1080], [390, 844], [1280, 400]]) {
    await page.setViewportSize({ width: vw, height: vh });
    await page.goto(target + '?intro=1', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#hashcodPlatformIntro .hpi-stage', { state: 'attached' });
    await page.waitForTimeout(700); // entrance animation
    const m = await page.evaluate(() => {
      const r = el => { const b = document.querySelector(el).getBoundingClientRect(); return { l: b.left, t: b.top, w: b.width, h: b.height, r: b.right, b: b.bottom }; };
      return { vw: innerWidth, vh: innerHeight, root: r('#hashcodPlatformIntro'), img: r('.hpi-stage'), btn: r('#hashcodPlatformIntroEnter'),
        z: getComputedStyle(document.querySelector('#hashcodPlatformIntro')).zIndex, over: getComputedStyle(document.documentElement).overflow,
        focused: document.activeElement && document.activeElement.id };
    });
    assert(m.root.w === vw && m.root.h === vh, `${vw}x${vh}: the welcome fills the screen`);
    assert(m.img.l <= 0.5 && m.img.t <= 0.5 && m.img.r >= vw - 0.5 && m.img.b >= vh - 0.5, `${vw}x${vh}: the animation fills the whole screen`);
    assert(m.btn.w >= 44 && Math.abs(m.btn.w - m.btn.h) < 1, `${vw}x${vh}: the button is a touch-sized square`);
    assert(m.btn.r <= vw + 0.5 && m.btn.b <= vh + 0.5 && m.btn.l >= 0 && m.btn.t >= 0, `${vw}x${vh}: the button is always fully visible`);
    assert(vw - m.btn.r < 40 && vh - m.btn.b < 40 && vw - m.btn.r >= 8 && vh - m.btn.b >= 8, `${vw}x${vh}: the button sits in the bottom-right corner`);
    const logo = await page.evaluate(() => { const i = document.querySelector('.hpi-logo'), b = i.getBoundingClientRect(); return { l: b.left, t: b.top, w: b.width, r: b.right, ok: i.complete && i.naturalWidth > 0 }; });
    assert(logo.ok && logo.l >= 0 && logo.t >= 0 && logo.l < 0.06 * vw + 16 && logo.t < 0.06 * vh + 40, `${vw}x${vh}: the logo sits at the top-left`);
    assert(logo.r <= vw, `${vw}x${vh}: the logo is fully visible`);
    assert.equal(m.focused, 'hashcodPlatformIntroEnter', 'the enter button takes focus');
    assert.equal(m.z, '2147483647'); assert.equal(m.over, 'hidden', 'the page behind does not scroll');
    assert.equal(await page.locator('#d5CenterEmptyStateAction').evaluate(el => el.closest('[inert]') !== null), true, 'the platform is inert behind the welcome');
  }
  // A transform / filter / contain on <body> must not shrink the welcome (the overlay lives under <html>, not inside <body>).
  await page.setViewportSize({ width: 1920, height: 930 });
  await page.goto(target + '?intro=1', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#hashcodPlatformIntro .hpi-stage', { state: 'attached' });
  await page.evaluate(() => { const st = document.body.style; st.setProperty('transform', 'scale(.9375)'); st.setProperty('transform-origin', '0 0'); st.setProperty('filter', 'saturate(1)'); st.setProperty('contain', 'paint'); st.setProperty('width', '1800px'); st.setProperty('height', '900px'); });   // CSSOM: inline <style> is blocked by the page CSP
  await page.waitForTimeout(700);
  const trapped = await page.evaluate(() => { const b = document.querySelector('#hashcodPlatformIntro').getBoundingClientRect(); return [b.left, b.top, b.width, b.height, innerWidth, innerHeight, document.querySelector('#hashcodPlatformIntro').parentElement.tagName]; });
  assert.deepEqual(trapped, [0, 0, 1920, 930, 1920, 930, 'HTML'], 'the welcome still fills the window when <body> is transformed');
  // The original transparent logo is rendered black by its scoped CSS filter.
  await page.goto(target + '?intro=1', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('.hpi-logo')?.complete);
  const logoPx = await page.evaluate(() => { const i = document.querySelector('.hpi-logo'), c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight;
    const x = c.getContext('2d'); x.filter = getComputedStyle(i).filter; x.drawImage(i, 0, 0); const px = (a, b) => x.getImageData(a, b, 1, 1).data[3];
    let solid = 0, black = 0; const d = x.getImageData(0, 0, c.width, c.height).data; for (let k = 0; k < d.length; k += 4) if (d[k + 3] > 240) { solid += 1; if (d[k] < 5 && d[k + 1] < 5 && d[k + 2] < 5) black += 1; }
    return { corners: [px(0, 0), px(c.width - 1, 0), px(0, c.height - 1), px(c.width - 1, c.height - 1)], solid: solid / (d.length / 4), black: solid ? black / solid : 0 }; });
  assert.deepEqual(logoPx.corners, [0, 0, 0, 0], 'logo corners are transparent');
  assert(logoPx.solid > 0.05 && logoPx.solid < 0.5 && logoPx.black > 0.99, 'logo ink is opaque and black');
  assert.equal(await page.$eval('#hashcodPlatformIntro', b => getComputedStyle(b).backgroundColor), 'rgb(247, 247, 247)', 'welcome background uses Charcoal Black alabaster base');
  assert.equal(await page.$eval('#hashcodPlatformIntroEnter', b => getComputedStyle(b).backgroundColor), 'rgb(0, 0, 0)', 'button background is black');
  assert.equal(await page.$eval('#hashcodPlatformIntroEnter', b => getComputedStyle(b).color), 'rgb(255, 255, 255)', 'button arrow contrasts with black');
  await waitFor(page, () => [...document.querySelectorAll('.hpi-tree')].length === 2 && [...document.querySelectorAll('.hpi-tree')].every(i => i.complete && i.naturalWidth > 0), undefined, { timeout: 10000 });
  await page.goto(target + '?intro=1', { waitUntil: 'domcontentloaded' });
  assert.equal(await page.locator('#hashcodPlatformIntro .hpi-map-title').textContent(), 'Tokenization');
  // Abajo ya no está la pregunta: una nube de logos de IA en movimiento (como LogoCloudMarquee)
  assert.equal(await page.locator('#hashcodPlatformIntro .hpi-question').count(), 0, 'the old question is gone');
  const names = await page.locator('#hashcodPlatformIntro .hpi-logos-list:not([aria-hidden]) li').allTextContents();
  for (const n of ['Claude', 'ChatGPT', 'Gemini', 'Hermes', 'DeepSeek', 'Higgsfield']) assert(names.includes(n), n + ' in the logo cloud');
  assert.equal(names.length, 16);
  assert.equal(await page.locator('#hashcodPlatformIntro .hpi-logos-list[aria-hidden="true"] li').count(), 16, 'second copy for a seamless loop');
  await waitFor(page, () => [...document.querySelectorAll('.hpi-logos img')].every(i => i.complete && i.naturalWidth > 0), undefined, { timeout: 10000 });
  const x0 = await page.$eval('.hpi-logos-track', t => t.getBoundingClientRect().left);
  await page.waitForTimeout(700);
  assert(await page.$eval('.hpi-logos-track', t => t.getBoundingClientRect().left) < x0 - 5, 'the logos move');
  const lb = await page.$eval('.hpi-logos', e => e.getBoundingClientRect().toJSON()), eb = await page.$eval('#hashcodPlatformIntroEnter', e => e.getBoundingClientRect().toJSON());
  assert(lb.right <= eb.left, 'the logos never run under the enter button');
  {
    // también con «movimiento reducido» activado en el sistema: se mueven solas y sin barra de desplazamiento
    const reduced = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    await reduced.goto(target + '?intro=1', { waitUntil: 'domcontentloaded' });
    await reduced.waitForSelector('.hpi-logos-track');
    const r0 = await reduced.$eval('.hpi-logos-track', t => t.getBoundingClientRect().left);
    await reduced.waitForTimeout(700);
    assert(await reduced.$eval('.hpi-logos-track', t => t.getBoundingClientRect().left) < r0 - 5, 'the logos move with reduced motion too');
    assert.equal(await reduced.$eval('.hpi-logos', e => getComputedStyle(e).overflowX), 'hidden', 'no scrollbar');
    await reduced.close();
  }
  await page.waitForSelector('#hashcodPlatformIntro .hpi-world');
  assert.equal(await page.locator('.hpi-world-marker').count(), 10);
  assert.equal(await page.locator('#hashcodPlatformIntro .hpi-integration-card').count(), 0);
  // A first-time visitor has not accepted the policy yet: that lock must not make the welcome itself inert (the button
  // used to be dead), and it must still be in force once the welcome lifts.
  {
    const fresh = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await fresh.goto(target + '?intro=1', { waitUntil: 'domcontentloaded' });
    await fresh.waitForSelector('#hashcodPlatformIntroEnter');
    await waitFor(fresh, () => document.body.classList.contains('hpc-locked'), { timeout: 20000 });
    assert.equal(await fresh.$eval('#hashcodPlatformIntro', el => el.inert), false, 'the policy lock never makes the welcome inert');
    await fresh.click('#hashcodPlatformIntroEnter', { timeout: 5000 });
    await waitFor(fresh, () => !document.getElementById('hashcodPlatformIntro'), { timeout: 5000 });
    assert.equal(await fresh.evaluate(() => document.body.classList.contains('hpc-locked') && document.querySelector('main').inert), true, 'the platform stays locked until the policy is accepted');
    assert.equal(await fresh.evaluate(() => { const f = document.getElementById('d5PreviewPolicyFooter'); return !f || !f.inert; }), true, 'the consent footer stays usable');
    await fresh.close();
  }
  // Pressing the button lifts the welcome and hands the page to the platform.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(target + '?intro=1', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#hashcodPlatformIntroEnter');
  const done = page.evaluate(() => new Promise(resolve => window.addEventListener('hashcod:platform-intro-done', () => resolve(true), { once: true })));
  await page.click('#hashcodPlatformIntroEnter');
  assert.equal(await done, true, 'the intro announces that it is done');
  assert.equal(await page.locator('#hashcodPlatformIntro').count(), 0, 'the welcome is removed');
  assert.equal(await page.evaluate(() => document.documentElement.style.overflow + document.body.style.overflow), '', 'page scrolling is restored');
  assert.equal(await page.locator('#d5CenterEmptyStateAction').evaluate(el => el.closest('[inert]') !== null), false, 'the platform is interactive again');
  assert.deepEqual(componentErrors, []);
  console.log('Platform intro: OK');
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
