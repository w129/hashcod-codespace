// Local agent: persistent sessions. A shell keeps running after the socket closes (tab closed, network drop), can be resumed with its
// scrollback, and none of that weakens the access controls. Run for both the pipe and the PTY backend.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const WebSocket = require(path.resolve(__dirname, '../../local-agent/node_modules/ws'));
const { createLocalTerminalServer } = require('../../local-agent/terminal-server');

const GOOD = 'https://hashcodcodespace.dev';
const OTHER = 'https://other-allowed.example';
const until = async (fn, ms = 6000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 30)); } throw new Error('timeout waiting for condition'); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function pair(port, origin) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/hashcod-agent/pair', headers: { Host: `127.0.0.1:${port}`, Origin: origin, 'Content-Type': 'application/json' } }, (res) => {
      let d = ''; res.on('data', (c) => d += c); res.on('end', () => resolve(JSON.parse(d)));
    }); r.on('error', reject); r.end('{}');
  });
}
function open(port, origin = GOOD) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/hashcod-agent/term`, { headers: { Origin: origin } });
    const c = { ws, msgs: [], code: null }; ws.on('message', (d) => c.msgs.push(JSON.parse(d.toString()))); ws.on('close', (code) => { c.code = code; });
    ws.on('open', () => resolve(c)); ws.on('error', () => resolve(c));
  });
}
const out = (c) => c.msgs.filter((m) => m.type === 'output').map((m) => m.data).join('');
const auth = (c, token, extra = {}) => c.ws.send(JSON.stringify(Object.assign({ type: 'auth', token }, extra)));

async function run(usePty) {
  const label = usePty ? 'pty' : 'pipe';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-persist-')); const progress = path.join(dir, 'progress.txt');
  const server = createLocalTerminalServer({ allowedOrigins: [GOOD, OTHER], approve: async () => true, shell: '/bin/sh', cwd: dir, usePty, maxSessions: 4, maxDetached: 2,
    detachedTtlMs: 60000, replayBytes: 4096, authTimeoutMs: 800, denyCooldownMs: 0 });
  const port = await server.listen(0, 1);
  try {
    const { token } = await pair(port, GOOD); const other = (await pair(port, OTHER)).token;

    // 1) the process keeps running while nobody is connected
    const a = await open(port); auth(a, token, { persist: true, cols: 100, rows: 30 });
    const ready = await until(() => a.msgs.find((m) => m.type === 'ready'));
    assert(/^[0-9a-f]{32}$/.test(ready.session) && ready.persist === true && ready.resumed === false, `[${label}] persistent session announces an unguessable id`);
    a.ws.send(JSON.stringify({ type: 'input', data: `echo before-disconnect; (for i in 1 2 3 4; do echo tick$i >> ${progress}; sleep 0.4; done; echo finished >> ${progress}) &\n` }));
    await until(() => out(a).includes('before-disconnect'));
    a.ws.close();                                                                            // the user closes the tab
    await until(() => server.sessionCount() === 1 && server.detachedCount() === 1);
    assert.strictEqual(server.sessionCount(), 1, 'the session is still alive after the socket closed');
    await until(() => fs.existsSync(progress) && fs.readFileSync(progress, 'utf8').includes('finished'), 8000);
    assert(fs.readFileSync(progress, 'utf8').includes('tick4'), 'the background job kept running with nobody connected');

    // 2) resume: same session, scrollback replayed, still interactive
    const b = await open(port); auth(b, token, { session: ready.session, cols: 90, rows: 25 });
    const r2 = await until(() => b.msgs.find((m) => m.type === 'ready'));
    assert.strictEqual(r2.resumed, true, 'resumed flag');
    await until(() => b.msgs.find((m) => m.replay === true)); assert(out(b).includes('before-disconnect'), 'the scrollback is replayed on resume');
    b.ws.send(JSON.stringify({ type: 'input', data: 'echo after-resume-$((6*7))\n' }));
    await until(() => out(b).includes('after-resume-42'));
    assert.strictEqual(server.detachedCount(), 0, 'attached again');

    // 3) takeover: a new socket replaces the old one
    const c = await open(port); auth(c, token, { session: ready.session });
    await until(() => b.code === 4409); assert.strictEqual(b.code, 4409, 'the previous socket is closed with 4409 (taken over)');
    await until(() => c.msgs.find((m) => m.type === 'ready' && m.resumed));
    c.ws.send(JSON.stringify({ type: 'input', data: 'echo second-$((5*5))\n' })); await until(() => out(c).includes('second-25'));

    // 4) access control: ids alone are worthless
    const wrong = await open(port); auth(wrong, 'f'.repeat(64), { session: ready.session }); await until(() => wrong.code !== null);
    assert.strictEqual(wrong.code, 4401, 'a wrong token cannot resume (token is checked before the session)');
    const cross = await open(port, OTHER); auth(cross, other, { session: ready.session }); await until(() => cross.code !== null);
    assert.strictEqual(cross.code, 4404, 'another origin cannot resume it (looks exactly like an unknown session)');
    for (const bad of ['0'.repeat(32), 'nope', '../../etc', 42]) {
      const x = await open(port); auth(x, token, { session: bad }); await until(() => x.code !== null);
      assert.strictEqual(x.code, 4404, `unknown or malformed session id is refused: ${JSON.stringify(bad)}`);
    }
    const lst = await open(port); auth(lst, token, { list: true }); await until(() => lst.msgs.find((m) => m.type === 'sessions'));
    assert.deepStrictEqual(lst.msgs.find((m) => m.type === 'sessions').sessions.map((s) => s.id), [ready.session], 'the list shows this origin\'s sessions');
    const lst2 = await open(port, OTHER); auth(lst2, other, { list: true }); await until(() => lst2.msgs.find((m) => m.type === 'sessions'));
    assert.deepStrictEqual(lst2.msgs.find((m) => m.type === 'sessions').sessions, [], 'another origin sees none');

    // 5) end kills it for real (no process left writing)
    c.ws.send(JSON.stringify({ type: 'input', data: `(while :; do echo alive >> ${progress}.live; sleep 0.1; done) &\n` }));
    await until(() => fs.existsSync(progress + '.live'));
    c.ws.send(JSON.stringify({ type: 'end' })); await until(() => c.code === 1000 && server.sessionCount() === 0);
    const size = fs.statSync(progress + '.live').size; await sleep(600);
    assert.strictEqual(fs.statSync(progress + '.live').size, size, 'ending the session kills the shell and its children');

    // 6) default is unchanged: without persist the shell dies with the socket
    const d = await open(port); auth(d, token); await until(() => d.msgs.find((m) => m.type === 'ready'));
    assert.strictEqual(d.msgs.find((m) => m.type === 'ready').session, undefined, 'no session id without persist');
    d.ws.close(); await until(() => server.sessionCount() === 0);

    // 7) caps: at most maxDetached detached sessions
    const keep = [];
    for (let i = 0; i < 2; i++) { const k = await open(port); auth(k, token, { persist: true }); await until(() => k.msgs.find((m) => m.type === 'ready')); keep.push(k); }
    keep.forEach((k) => k.ws.close()); await until(() => server.detachedCount() === 2);
    const over = await open(port); auth(over, token, { persist: true }); await until(() => over.code !== null);
    assert.strictEqual(over.code, 4429, 'a third detached session is refused (cap)');

    // 8) revoking access ends detached sessions too
    server.revokeAll(); await until(() => server.sessionCount() === 0);
    const afterRevoke = await open(port); auth(afterRevoke, token, { persist: true }); await until(() => afterRevoke.code !== null);
    assert.strictEqual(afterRevoke.code, 4401, 'revoked tokens stop working');
    console.log(`  [${label}] ok`);
  } finally { await server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
}

async function extra() {
  // scrollback is capped; detached sessions expire; persistence can be disabled
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-persist2-'));
  const server = createLocalTerminalServer({ allowedOrigins: [GOOD], approve: async () => true, shell: '/bin/sh', cwd: dir, usePty: false, detachedTtlMs: 700, replayBytes: 2000, denyCooldownMs: 0 });
  const port = await server.listen(0, 1);
  try {
    const { token } = await pair(port, GOOD);
    const a = await open(port); auth(a, token, { persist: true }); const r = await until(() => a.msgs.find((m) => m.type === 'ready'));
    a.ws.send(JSON.stringify({ type: 'input', data: 'i=0; while [ $i -lt 400 ]; do echo line-$i-xxxxxxxxxxxxxxxxxxxxxxxx; i=$((i+1)); done; echo THE-END\n' }));
    await until(() => out(a).includes('THE-END')); a.ws.close(); await until(() => server.detachedCount() === 1);
    const b = await open(port); auth(b, token, { session: r.session }); await until(() => b.msgs.find((m) => m.replay));
    const replay = b.msgs.find((m) => m.replay).data;
    assert(Buffer.byteLength(replay) < 2000 + 200 && replay.includes('THE-END') && !replay.includes('line-0-'), 'the scrollback is capped and keeps the most recent output');
    b.ws.close(); await until(() => server.detachedCount() === 1);
    await until(() => server.sessionCount() === 0, 4000);
    assert.strictEqual(server.sessionCount(), 0, 'a detached session expires after its TTL');
    const gone = await open(port); auth(gone, token, { session: r.session }); await until(() => gone.code !== null); assert.strictEqual(gone.code, 4404, 'and can no longer be resumed');
  } finally { await server.close(); }
  const off = createLocalTerminalServer({ allowedOrigins: [GOOD], approve: async () => true, shell: '/bin/sh', cwd: dir, usePty: false, allowPersist: false, denyCooldownMs: 0 });
  const p2 = await off.listen(0, 1);
  try {
    const { token } = await pair(p2, GOOD); const a = await open(p2); auth(a, token, { persist: true }); const r = await until(() => a.msgs.find((m) => m.type === 'ready'));
    assert.strictEqual(r.persist, false, 'allowPersist=false ignores the request');
    a.ws.close(); await until(() => off.sessionCount() === 0);
  } finally { await off.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  console.log('  [limits] ok');
}

(async () => {
  await run(false);
  let ptyOk = true; try { require(path.resolve(__dirname, '../../local-agent/node_modules/node-pty')); } catch { ptyOk = false; }
  if (ptyOk) await run(true); else console.log('  [pty] skipped: node-pty not installed here');
  await extra();
  console.log('Agente local: sesiones persistentes (el proceso sigue sin cliente, se recupera con su historial, sin debilitar el acceso) OK');
})().catch((e) => { console.error(e); process.exit(1); });
