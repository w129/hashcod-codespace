'use strict';
// Shogi (docs/SHOGI.md), API real de punta a punta: router.php por HTTPS (php-cgi), PostgreSQL real (shared-kv) y el motor
// hashcod-shogi compilado desde opencriptg-web/cmd/shogi. Nada simulado: cada jugada la decide el motor de verdad.
//   HASHCOD_STATE_DATABASE_URL=postgresql://hc@127.0.0.1:54329/hcstate node tests/e2e/test_shogi_api.js
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const db = process.env.HASHCOD_STATE_DATABASE_URL || 'postgresql://hc@127.0.0.1:54329/hcstate';

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shogi-'));
  let app;
  try {
    const bin = path.join(tmp, 'hashcod-shogi');
    execFileSync('go', ['build', '-trimpath', '-o', bin, './cmd/shogi'], { cwd: path.join(root, 'opencriptg-web'), stdio: 'inherit' });
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
      APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', HASHCOD_STATE_DATABASE_URL: db,
      HASHCOD_SHARED_CLOUD_URL: 'https://127.0.0.1:9/functions/v1/hashcod-shared-cloud', REDIS_URL: '', HASHCOD_SHOGI_BIN: bin };
    app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
    const base = app.url, host = base.replace('https://', '');
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
    const now = Math.floor(Date.now() / 1000), exp = now + 86400;
    const cookieFor = uid => 'hashcod_auth_v1=' + seal({ kind: 'auth-v1', host, uid, email: 'HC4K-SHOG-2026', exp, ca: 0, ep: 0 });
    const api = (cookie, body) => fetch(base + '/api/shogi', { method: body ? 'POST' : 'GET',
      headers: { Origin: base, 'X-Requested-With': 'XMLHttpRequest', Cookie: cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined }).then(async r => ({ status: r.status, ...(await r.json()) }));
    const uid = crypto.randomUUID(), me = cookieFor(uid);

    // 1) La primera vez hay partida contra la IA (nivel Fácil, sente), con las 30 jugadas legales de la salida.
    let g = await api(me);
    assert.equal(g.ok, true, JSON.stringify(g));
    assert.deepEqual([g.settings.mode, g.settings.level, g.settings.human, g.state.status, g.state.legal.length, g.aiTurn], ['ai', 2, 'b', 'playing', 30, false]);

    // 2) Sin cabecera de mismo origen no se entra.
    assert.equal((await fetch(base + '/api/shogi', { headers: { Cookie: me } })).status, 403);

    // 3) Una jugada ilegal se rechaza con el motor; una legal se guarda y le toca a la IA.
    let r = await api(me, { action: 'move', usi: '7g7e', n: 0 });
    assert.equal(r.status, 422); assert.match(r.error, /no es legal/);
    r = await api(me, { action: 'move', usi: '7g7f', n: 0 });
    assert.equal(r.ok, true); assert.equal(r.state.moves, 1); assert.equal(r.aiTurn, true);
    assert.equal(r.state.history[0].kif, '７六歩(77)');
    assert.equal((await api(me, { action: 'move', usi: '2g2f', n: 1 })).status, 409, 'ahora le toca a la IA');

    // 4) La IA responde con una jugada legal; la página que aún cree que hay 0 jugadas recibe 409 con la partida buena.
    r = await api(me, { action: 'ai', n: 1 });
    assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.state.moves, 2); assert.equal(r.aiTurn, false);
    assert.match(r.ai.usi, /^([1-9][a-i]){2}\+?$|^[PLNSGBR]\*[1-9][a-i]$/);
    const stale = await api(me, { action: 'move', usi: '2g2f', n: 0 });
    assert.equal(stale.status, 409); assert.equal(stale.game.state.moves, 2);

    // 5) Pista sin jugar: es una jugada legal y la partida no cambia.
    r = await api(me, { action: 'hint', n: 2 });
    assert.ok(r.state.legal.includes(r.hint.usi)); assert.equal(r.state.moves, 2);

    // 6) Deshacer contra la IA quita la respuesta y la jugada propia.
    r = await api(me, { action: 'undo', n: 2 });
    assert.equal(r.state.moves, 0); assert.equal(r.aiTurn, false);

    // 7) Con ventaja (sin torre ni alfil), la IA da la ventaja, es gote y mueve primero; abandonar suma una derrota.
    r = await api(me, { action: 'new', mode: 'ai', level: 1, side: 'w', handicap: 'two' });
    assert.equal(r.settings.human, 'b', 'con ventaja la persona juega con sente'); assert.equal(r.state.side, 'w'); assert.equal(r.aiTurn, true);
    r = await api(me, { action: 'ai', n: 0 });
    assert.equal(r.state.moves, 1); assert.equal(r.aiTurn, false);
    r = await api(me, { action: 'resign', n: 1 });
    assert.deepEqual([r.state.status, r.state.winner, r.stats.losses], ['resign', 'w', 1]);
    const kif = await api(me, { action: 'kif' });
    assert.match(kif.kif, /手合割：二枚落ち/); assert.match(kif.kif, /下手：Tú/); assert.match(kif.kif, /投了/); assert.match(kif.name, /^shogi-\d{8}-\d{6}\.kif$/);
    // Deshacer una partida contada la descuenta.
    r = await api(me, { action: 'undo', n: 1 });
    assert.equal(r.stats.losses, 0); assert.equal(r.state.status, 'playing');

    // 8) Importar una posición SFEN (2 jugadores): el peón soltado que daría mate es ilegal (uchifuzume), el oro da mate.
    r = await api(me, { action: 'import', sfen: '8k/6G2/7S1/9/9/9/9/9/4K4 b GP 1', mode: 'local' });
    assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.settings.mode, 'local');
    assert.equal(r.state.legal.includes('P*1b'), false);
    assert.equal((await api(me, { action: 'move', usi: 'P*1b', n: 0 })).status, 422);
    r = await api(me, { action: 'move', usi: 'G*1b', n: 0 });
    assert.deepEqual([r.state.status, r.state.winner], ['checkmate', 'b']);
    assert.equal((await api(me, { action: 'move', usi: '1a2a', n: 1 })).status, 422, 'después del mate no se juega');
    assert.equal((await api(me, { action: 'import', sfen: 'k8/9/9 b - 1' })).status, 422, 'un SFEN roto no se importa');

    // 9) Otra cuenta tiene su propia partida.
    const other = await api(cookieFor(crypto.randomUUID()));
    assert.equal(other.state.moves, 0); assert.notEqual(other.id, r.id);

    // 10) Alguien cambia la partida en la base de datos con una jugada ilegal: el servidor la rehace desde el principio y no la acepta.
    const psql = sql => execFileSync('psql', [db, '-qtAc', sql], { encoding: 'utf8' }).trim();
    assert.equal(psql(`select count(*) from hc_kv where ns = 'shogi' and k = 'u:${uid}'`), '1');
    psql(`update hc_kv set v = jsonb_set(v::jsonb, '{game,moves}', '["5i5a"]')::text where ns = 'shogi' and k = 'u:${uid}'`);
    r = await api(me);
    assert.equal(r.status, 422); assert.match(r.error, /no es legal/);
    r = await api(me, { action: 'new', mode: 'ai', level: 3, side: 'b', handicap: 'even' });
    assert.equal(r.ok, true); assert.equal(r.state.moves, 0);
    console.log('Shogi API: partida guardada por cuenta en PostgreSQL, jugadas comprobadas por el motor (ilegal 422), IA real, pista, deshacer, ventaja con IA como gote, abandono contado y descontado, KIF, uchifuzume, otra pestaña (409), otra cuenta aislada y manipulación en la base rechazada.');
  } finally { app?.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
