import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MARKET_IMPORT_BYTES, MARKET_IMPORT_ROWS, parseMarketHistory } from '../center-empty-state-build/admin/market-import.mjs';

const candle = { time: 1735689600, open: 10, high: 13, low: 9, close: 11 };

test('imports only closed traded candles from a matching live FastAPI snapshot', () => {
  const row = { type: 'candle', interval_ms: 1000, mode: 'live', synthetic: false, closed: true, no_trade: false,
    candle: { ...candle, timestamp: candle.time * 1000 } };
  delete row.candle.time;
  const snapshot = { type: 'snapshot', symbol: 'TEST', interval_ms: 1000, mode: 'live', candles: [row,
    { ...row, closed: false }, { ...row, no_trade: true }] };
  assert.deepEqual(parseMarketHistory(JSON.stringify(snapshot), { symbol: 'TEST', interval: '1s' }), [candle]);
  assert.throws(() => parseMarketHistory(JSON.stringify(snapshot), { symbol: 'OTHER', interval: '1s' }), /coincidir/);
  assert.throws(() => parseMarketHistory(JSON.stringify({ ...snapshot, mode: 'demo' }), { symbol: 'TEST', interval: '1s' }), /modo live/);
});

test('imports CSV headers, dates and optional volume and sorts oldest first', () => {
  const parsed = parseMarketHistory('date,open,high,low,close,volume\r\n2025-01-02,10,13,9,11,1\r\n"2025-01-01",10,13,9,11,\r\n');
  assert.deepEqual(parsed, [candle, { ...candle, time: 1735776000, volume: 1 }]);
});

test('imports semicolon CSV and JSON with millisecond timestamps', () => {
  assert.deepEqual(parseMarketHistory('time;open;high;low;close\n1735689600000;10;13;9;11'), [candle]);
  assert.deepEqual(parseMarketHistory(JSON.stringify({ candles: [candle] })), [candle]);
});

test('rejects malformed rows, duplicate timestamps and inconsistent data', () => {
  assert.throws(() => parseMarketHistory('time,open,high,low,close\n2025-02-30,10,13,9,11'), /fecha inválida/);
  assert.throws(() => parseMarketHistory('time,open,high,low,close\n2025-01-01,10,13'), /columnas incompletas/);
  assert.throws(() => parseMarketHistory(JSON.stringify([candle, candle])), /repite una fecha/);
  assert.throws(() => parseMarketHistory(JSON.stringify([{ ...candle, high: 8 }])), /inconsistentes/);
  assert.throws(() => parseMarketHistory(JSON.stringify([{ ...candle, volume: -1 }])), /volumen inválido/);
});

test('bounds file size and candle count before normalization', () => {
  assert.throws(() => parseMarketHistory('x'.repeat(MARKET_IMPORT_BYTES + 1)), /256 KiB/);
  assert.throws(() => parseMarketHistory(JSON.stringify(Array(MARKET_IMPORT_ROWS + 1).fill(candle))), /2[,.]?000|2000/);
});
