import { strict as assert } from 'node:assert';
import { heikinAshi, sma, rsi } from '../center-empty-state-build/market/series.mjs';

const values = [3, 5, 7, 6].map((close, i) => ({ time: i + 1, open: close - 1, high: close + 1, low: close - 2, close }));
assert.deepEqual(sma(values, 3), [{ time: 3, value: 5 }, { time: 4, value: 6 }]);
assert.equal(rsi(values, 3), 80);
assert.equal(rsi(values.slice(0, 3), 3), null);
assert.equal(rsi(values.map(row => ({ ...row, close: 1 })), 3), 0);
assert.deepEqual(heikinAshi(values.slice(0, 2)), [
  { time: 1, open: 2.5, high: 4, low: 1, close: 2.5 },
  { time: 2, open: 2.5, high: 6, low: 2.5, close: 4.5 },
]);
console.log('Market indicators passed');
