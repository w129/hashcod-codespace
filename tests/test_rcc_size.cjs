const { rccSize } = require('../ninjatrader8/size.js');
const assert = require('assert');

const example = rccSize({
  mode: 'risk',
  balance: 50000,
  riskPct: 0.5,
  stopPoints: 20,
  pointValue: 2,
  rr: 2,
  target: true,
  limits: true,
  maxPerOrder: 5,
  maxPosition: 10,
  openQty: 0,
  capStop: false
});
assert.strictEqual(example.blocked, false);
assert.strictEqual(example.contracts, 5);
assert.strictEqual(example.riskMoney, 200);
assert.strictEqual(example.rewardMoney, 400);
assert.ok(example.notes.some((note) => note.includes('Recortado al tope por orden (5)')));

const fixed = rccSize({ mode: 'fixed', qty: 1, stopPoints: 40, pointValue: 2, rr: 2, target: true, limits: false });
assert.strictEqual(fixed.contracts, 1);
assert.strictEqual(fixed.riskMoney, 80);

const empty = rccSize({ mode: 'risk', balance: 100, riskPct: 0.5, stopPoints: 20, pointValue: 50, rr: 2, limits: false });
assert.strictEqual(empty.blocked, true);

console.log('OK rcc size');
