#!/usr/bin/env node
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { open, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const limit = 999999999999999n;
const address = /^hsc1-[a-f0-9]{64}$/;
const hex = /^[a-f0-9]{64}$/;
const genesis = '0'.repeat(64);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const derPrefix = Buffer.from('302a300506032b6570032100', 'hex');

function ensure(condition, message) {
  if (!condition) throw new Error(message);
}

function decode(text, bytes) {
  ensure(typeof text === 'string', 'Expected base64');
  const value = Buffer.from(text, 'base64');
  ensure(value.toString('base64') === text && (bytes === undefined || value.length === bytes), 'Invalid base64');
  return value;
}

function checkedSignature(key, message, signature) {
  return key.asymmetricKeyType === 'ed25519' && verify(null, Buffer.from(message), key, decode(signature, 64));
}

function credit(balances, to, units) {
  const next = (balances.get(to) ?? 0n) + units;
  ensure(next <= limit, 'Receiver balance above limit');
  balances.set(to, next);
}

function checkPayment(network, event, balances, spent) {
  const { from, to, units, previous, signature, publicKey, id } = event;
  ensure(typeof from === 'string' && address.test(from) && from !== to && previous === (spent.get(from) ?? genesis), 'Invalid payment chain');
  const raw = decode(publicKey, 32);
  ensure(from === 'hsc1-' + hash(raw), 'Public key does not match sender');
  const key = createPublicKey({ key: Buffer.concat([derPrefix, raw]), format: 'der', type: 'spki' });
  const message = ['hashcod-hsc-payment-v1', network, from, to, units, previous].join('\n');
  ensure(checkedSignature(key, message, signature), 'Invalid payment signature');
  const funds = balances.get(from) ?? 0n;
  ensure(funds >= BigInt(units), 'Payment overspends wallet');
  balances.set(from, funds - BigInt(units));
  spent.set(from, id);
}

function digestEvent(event) {
  const { id, consensus, ...fields } = event;
  const normalized = Object.fromEntries(Object.entries(fields).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  return hash(Buffer.from(JSON.stringify(normalized)));
}

function checkConsensus(network, parent, event) {
  const proof = event.consensus;
  const keys = proof.validators;
  ensure(Array.isArray(keys) && keys.length >= 3 && keys.length <= 15 && new Set(keys).size === keys.length, 'Invalid consensus validator set');
  const threshold = Math.floor(2 * keys.length / 3) + 1;
  const set = hash(['hashcod-hsc-set-v1', threshold, ...[...keys].sort()].join('\n'));
  const id = digestEvent(event);
  ensure(proof.network === network && proof.parent === parent && proof.set === set
    && proof.threshold === threshold && proof.candidate === id, 'Invalid persisted consensus proposal');
  const votes = Object.entries(proof.votes ?? {});
  ensure(votes.length >= threshold && votes.length <= keys.length, 'Invalid persisted consensus threshold');
  const message = ['hashcod-hsc-consensus-v1', network, set, parent, id].join('\n');
  for (const [key, signature] of votes) {
    ensure(keys.includes(key), 'Vote was not in the recorded validator set');
    const publicKey = createPublicKey({ key: Buffer.concat([derPrefix, decode(key, 32)]), format: 'der', type: 'spki' });
    ensure(checkedSignature(publicKey, message, signature), 'Invalid persisted consensus signature');
  }
}

export function verifySnapshot(envelope, issuer, network, prior = null, allowProposal = false) {
  ensure(typeof envelope?.payload === 'string' && envelope.payload.length <= 24000000, 'Snapshot exceeds size limit');
  const bytes = decode(envelope.payload);
  const message = Buffer.concat([Buffer.from('hashcod-hsc-snapshot-v1\n'), bytes]);
  ensure(checkedSignature(issuer, message, envelope.signature), 'Invalid issuer signature');
  const data = JSON.parse(bytes);
  ensure(data.format === 'hashcod-hsc-snapshot-v1' && data.network === network && /^did:web:[A-Za-z0-9.-]+$/.test(network)
    && Array.isArray(data.events) && data.events.length <= 20000, 'Wrong network or invalid snapshot');
  ensure(allowProposal || !data.proposal, 'A proposal is not a finalized replica');
  const ids = new Set();
  const mints = new Set();
  const balances = new Map();
  const spent = new Map();
  let parent = genesis;
  for (const event of data.events) {
    ensure(event && typeof event.id === 'string' && typeof event.to === 'string' && hex.test(event.id) && !ids.has(event.id) && address.test(event.to) && Number.isSafeInteger(event.units)
      && event.units > 0 && BigInt(event.units) <= limit, 'Invalid or duplicate event');
    if (event.type === 'mint') {
      ensure(typeof event.mint === 'string' && hex.test(event.mint) && !mints.has(event.mint) && event.units === 1000000, 'Invalid or duplicate mint');
      mints.add(event.mint);
    } else {
      ensure(event.type === 'pay', 'Unknown event type');
      checkPayment(network, event, balances, spent);
    }
    if (event.consensus !== undefined) checkConsensus(network, parent, event);
    parent = event.id;
    ids.add(event.id);
    credit(balances, event.to, BigInt(event.units));
  }
  if (prior) {
    ensure(prior.events.length <= data.events.length, 'Checkpoint rollback');
    ensure(prior.events.every((event, i) => JSON.stringify(event) === JSON.stringify(data.events[i])), 'Checkpoint conflicts with the local replica');
  }
  return { events: data.events, proposal: data.proposal, summary: { network, height: data.events.length, checkpoint: hash(bytes),
    supplyUnits: String(BigInt(mints.size) * 1000000n), wallets: balances.size } };
}

function voteMessage({ network, height, checkpoint }) {
  return ['hashcod-hsc-validator-v1', network, height, checkpoint].join('\n');
}

export function attest(summary, privateKey) {
  ensure(privateKey.asymmetricKeyType === 'ed25519', 'Validator key must be Ed25519');
  return { ...summary, signature: sign(null, Buffer.from(voteMessage(summary)), privateKey).toString('base64') };
}

export function quorum(summary, threshold, votes) {
  ensure(Number.isSafeInteger(threshold) && threshold > 0, 'Invalid threshold');
  const voters = new Set();
  for (const { key, vote } of votes) {
    if (vote.network !== summary.network || vote.height !== summary.height || vote.checkpoint !== summary.checkpoint) continue;
    if (checkedSignature(key, voteMessage(summary), vote.signature)) {
      voters.add(hash(key.export({ type: 'spki', format: 'der' })));
    }
  }
  return { valid: voters.size >= threshold, signatures: voters.size, threshold };
}

const readJson = async path => JSON.parse(await readFile(path, 'utf8'));

async function authorizeProposal(prior, proposalFile, issuer, network, keyFile, stateFile, set) {
  const candidate = verifySnapshot(await readJson(proposalFile), issuer, network, prior, true);
  const proof = candidate.proposal;
  const event = candidate.events.at(-1);
  ensure(proof && proof.network === network && hex.test(set) && proof.set === set
    && candidate.events.length === prior.events.length + 1
    && proof.parent === (prior.events.at(-1)?.id ?? genesis) && proof.candidate === event.id,
    'Proposal does not extend the verified replica or match the pinned validator set');
  const { id } = event;
  ensure(event.consensus === undefined && digestEvent(event) === id, 'Proposal digest does not match the operation');

  const privateKey = createPrivateKey(await readFile(keyFile));
  ensure(privateKey.asymmetricKeyType === 'ed25519', 'Validator key must be Ed25519');
  const publicKey = createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64');
  const slot = hash([publicKey, network, set, proof.parent].join('\n'));
  const lockPath = stateFile + '.lock';
  const lock = await open(lockPath, 'wx', 0o600);
  try {
    let state;
    try { state = await readJson(stateFile); }
    catch (error) { if (error.code !== 'ENOENT') throw error; state = {}; }
    ensure(state && typeof state === 'object' && !Array.isArray(state), 'Invalid validator vote state');
    ensure(!state[slot] || state[slot] === id, 'Validator already voted for another proposal on this parent');
    if (!state[slot]) {
      const pending = stateFile + '.pending-' + process.pid;
      await writeFile(pending, JSON.stringify({ ...state, [slot]: id }), { mode: 0o600, flag: 'wx', flush: true });
      await rename(pending, stateFile);
    }
    const message = ['hashcod-hsc-consensus-v1', network, set, proof.parent, id].join('\n');
    return { publicKey, signature: sign(null, Buffer.from(message), privateKey).toString('base64') };
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}

async function main([action, file, issuerFile, network, ...extra]) {
  ensure(['verify', 'sync', 'attest', 'quorum', 'vote'].includes(action) && file && issuerFile && network,
    'Usage: hsc-node.mjs verify|sync|attest|quorum|vote SNAPSHOT ISSUER.pem did:web:DOMAIN [arguments]');
  if (action === 'sync') {
    const [url] = extra;
    ensure(url && new URL(url).protocol === 'https:', 'Replica URL must use HTTPS');
    const token = process.env.HASHCOD_HSC_REPLICA_TOKEN;
    ensure(token, 'Missing HASHCOD_HSC_REPLICA_TOKEN');
    const lockPath = file + '.lock';
    const lock = await open(lockPath, 'wx', 0o600);
    try {
      const issuer = createPublicKey(await readFile(issuerFile));
      let prior = null;
      try { prior = verifySnapshot(await readJson(file), issuer, network); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      const response = await fetch(url, { headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal: AbortSignal.timeout(30000) });
      ensure(response.ok && response.body, 'Replica endpoint returned ' + response.status);
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        ensure(size <= 25000000, 'Replica response exceeds size limit');
        chunks.push(chunk);
      }
      const envelope = JSON.parse(Buffer.concat(chunks));
      const { summary } = verifySnapshot(envelope, issuer, network, prior);
      const pending = file + '.pending-' + process.pid;
      await writeFile(pending, JSON.stringify(envelope), { mode: 0o600, flag: 'wx' });
      await rename(pending, file);
      console.log(JSON.stringify(summary, null, 2));
    } finally {
      await lock.close();
      await unlink(lockPath);
    }
    return;
  }
  const issuer = createPublicKey(await readFile(issuerFile));
  const replica = verifySnapshot(await readJson(file), issuer, network);
  const { summary } = replica;
  if (action === 'vote') {
    ensure(extra.length === 4, 'Supply proposal JSON, validator private PEM, vote-state file, and pinned set digest');
    console.log(JSON.stringify(await authorizeProposal(replica, extra[0], issuer, network, extra[1], extra[2], extra[3]), null, 2));
  }
  if (action === 'verify') console.log(JSON.stringify(summary, null, 2));
  if (action === 'attest') console.log(JSON.stringify(attest(summary, createPrivateKey(await readFile(extra[0]))), null, 2));
  if (action === 'quorum') {
    const [threshold, ...paths] = extra;
    ensure(paths.length > 0 && paths.length % 2 === 0, 'Supply trusted validator PEM and vote JSON pairs');
    const votes = [];
    for (let i = 0; i < paths.length; i += 2) votes.push({
      key: createPublicKey(await readFile(paths[i])), vote: await readJson(paths[i + 1]),
    });
    const result = quorum(summary, Number(threshold), votes);
    console.log(JSON.stringify(result, null, 2));
    if (!result.valid) process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
