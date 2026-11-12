import assert from 'assert';
import { modeOf, modeOfEvent } from '../src/core/modeController';
import { MacroGuard, MacroLimitError, MAX_DEPTH } from '../src/core/macroManager';

declare const test: (name: string, fn: () => void) => void;

test('mode labels from engine state (i, v, V, Ctrl+V, R, Esc)', () => {
  assert.equal(modeOf({}, false), 'NORMAL');
  assert.equal(modeOf({ insertMode: true }, false), 'INSERT');
  assert.equal(modeOf({ insertMode: true }, true), 'REPLACE');
  assert.equal(modeOf({ visualMode: true }, false), 'VISUAL');
  assert.equal(modeOf({ visualMode: true, visualLine: true }, false), 'VISUAL LINE');
  assert.equal(modeOf({ visualMode: true, visualBlock: true }, false), 'VISUAL BLOCK');
  assert.equal(modeOf(null, false), 'OFF');
});

test('mode labels from vim-mode-change events', () => {
  assert.equal(modeOfEvent({ mode: 'insert' }), 'INSERT');
  assert.equal(modeOfEvent({ mode: 'replace' }), 'REPLACE');
  assert.equal(modeOfEvent({ mode: 'visual', subMode: 'linewise' }), 'VISUAL LINE');
  assert.equal(modeOfEvent({ mode: 'visual', subMode: 'blockwise' }), 'VISUAL BLOCK');
  assert.equal(modeOfEvent({ mode: 'visual', subMode: '' }), 'VISUAL');
  assert.equal(modeOfEvent({ mode: 'normal' }), 'NORMAL');
});

test('macro guard: key limit', () => {
  const g = new MacroGuard(100);
  g.userKey();
  for (let i = 0; i < 100; i++) g.macroKey('j');
  assert.throws(() => g.macroKey('j'), MacroLimitError);
  g.userKey();
  g.macroKey('j');
  assert.equal(g.replayed, 1, 'a new user key starts a new count');
});

test('macro guard: self-calling macro stops at the depth limit', () => {
  const g = new MacroGuard(1e6);
  g.userKey();
  let stopped = false;
  try { for (let i = 0; i < 1000; i++) { g.macroKey('@'); g.macroKey('a'); } } catch (e) { stopped = e instanceof MacroLimitError; }
  assert.ok(stopped);
  assert.ok(g.replayed <= 2 * MAX_DEPTH + 2);
});

test('macro guard: disabled macros never play', () => {
  const g = new MacroGuard(100, false);
  assert.throws(() => g.macroKey('x'), /desactivadas/);
});
