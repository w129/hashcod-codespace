'use strict';
// The approval question of the local terminal (local-agent/agent.js) in a REAL terminal (node-pty): an empty Enter (e.g. the one
// left over from pasting the install command on Windows) is not an answer — the agent asks again instead of denying (which used to
// block the site for 30 s as «recently denied»); «s» approves; «n» denies.
// Run: node tests/e2e/test_agent_approval_prompt.cjs
const assert = require('node:assert/strict');
const path = require('node:path');
const pty = require(path.resolve(__dirname, '../../local-agent/node_modules/node-pty'));
const SITE = 'https://hashcodcodespace.dev';
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const port = 47700 + Math.floor(Math.random() * 200);
  let out = '';
  const p = pty.spawn(process.execPath, [path.resolve(__dirname, '../../local-agent/agent.js'), '--origin', SITE, '--port', String(port), '--terminal-only'], { cols: 120, rows: 30, env: { ...process.env, HOME: '/tmp/no-hashcod-home' } });
  p.onData(d => { out += d; });
  const until = async (re, ms = 10000) => { for (let t = 0; t < ms && !re.test(out); t += 50) await sleep(50); assert(re.test(out), 'expected ' + re + ' in:\n' + out.slice(-600)); };
  const pair = () => fetch(`http://127.0.0.1:${port}/hashcod-agent/pair`, { method: 'POST', headers: { Origin: SITE, 'Content-Type': 'application/json' }, body: '{}' }).then(async r => ({ status: r.status, body: await r.json() }));
  try {
    await until(/escuchando solo en 127\.0\.0\.1/);
    assert(!/\[servidor\]/.test(out), '--terminal-only does not start the server link');
    let res = pair();
    await until(/¿Permitir que/);
    p.write('\r');                                  // the stray Enter
    await until(/Escribe s \(sí\) o n \(no\)/);
    p.write('s\r');
    res = await res;
    assert.equal(res.status, 200); assert(res.body.token, 'approved after the empty line');
    out = '';
    res = pair();
    await until(/¿Permitir que/);
    p.write('n\r');
    res = await res;
    assert.equal(res.status, 403, '«n» still denies');
    console.log('Approval prompt: an empty Enter asks again (no false «denied»), s approves, n denies; --terminal-only skips the server link');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { p.kill(); setTimeout(() => process.exit(process.exitCode || 0), 200); }
})();
