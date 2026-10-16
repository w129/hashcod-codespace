// The administrator voice window records until the speaker pauses (not a fixed 7 s), then posts the audio and enters.
// Uses Chromium's fake microphone fed with a synthetic tone (no real voice or biometric data in the repository).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hcvrec-'));
const wav = path.join(tmp, 'speech.wav');
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-t', '0.3', '-i', 'anullsrc=r=48000:cl=mono', '-f', 'lavfi', '-t', '3', '-i', 'sine=frequency=220:sample_rate=48000',
  '-f', 'lavfi', '-t', '6', '-i', 'anullsrc=r=48000:cl=mono', '-filter_complex', '[0][1][2]concat=n=3:v=0:a=1,volume=0.8', wav]);
const js = fs.readFileSync(path.join(__dirname, '../../components/admin-device.js'), 'utf8');

(async () => {
  const browser = await chromium.launch({ headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-file-for-fake-audio-capture=' + wav] });
  const page = await (await browser.newContext({ permissions: ['microphone'] })).newPage();
  let verifyAt = 0, uploaded = 0, sentToken = '';
  await page.route('http://localhost:9999/**', async route => {
    const u = route.request().url();
    if (u.endsWith('/')) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body><script src="/components/admin-device.js"></script></body>' });
    if (u.includes('admin-device.js')) return route.fulfill({ contentType: 'application/javascript', body: js });
    if (u.includes('/status')) return route.fulfill({ json: { ok: true, ipAllowed: true, authenticated: false, voiceRequired: true } });
    if (u.includes('/voice-challenge')) return route.fulfill({ json: { ok: true, phrase: 'uno dos tres cuatro cinco', token: 'tok', expiresIn: 120 } });
    if (u.includes('/voice-ready')) return route.fulfill({ json: { ok: true, ready: true } });
    if (u.includes('/voice-verify')) {
      verifyAt = Date.now(); const body = route.request().postDataBuffer() || Buffer.alloc(0); uploaded = body.length; sentToken = body.toString('latin1').includes('tok') ? 'tok' : '';
      return route.fulfill({ json: { ok: true, authenticated: true, expiresIn: 600 } });
    }
    return route.fulfill({ status: 404, body: '' });
  });
  await page.goto('http://localhost:9999/');
  await page.waitForFunction(() => window.HashcodAdmin);
  const entry = page.evaluate(() => window.HashcodAdmin.voiceEntry());
  const record = page.locator('#hashcodAdminVoice button', { hasText: 'Grabar' });
  await record.waitFor();
  assert.equal(await page.locator('#hashcodAdminVoice').getByText('uno dos tres cuatro cinco').count(), 1, 'the challenge phrase is shown');
  const t0 = Date.now(); await record.click();
  assert.equal(await entry, true, 'voice entry resolves after the server accepts');
  const seconds = (verifyAt - t0) / 1000;
  assert(seconds < 6, 'recording stops after the pause, not at the 7 s maximum: ' + seconds);
  assert(uploaded > 4000 && sentToken === 'tok', 'audio and challenge token are posted');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.adminAuthenticated), 'true', 'admin tools unlock after the voice is accepted');
  await browser.close();
  console.log('OK admin voice recording (' + seconds.toFixed(1) + ' s)');
})().catch(e => { console.error(e); process.exit(1); });
