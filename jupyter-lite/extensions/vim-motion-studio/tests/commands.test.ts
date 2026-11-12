import assert from 'assert';
import { EX_COMMANDS, GO_COMMANDS } from '../src/commands/exCommands';
import { jsReplacement, parseSubstitute, preview } from '../src/core/searchController';

declare const test: (name: string, fn: () => void) => void;

test('Ex commands call JupyterLab commands, never anything else', () => {
  const byName = Object.fromEntries(EX_COMMANDS.map(c => [c.name, c]));
  assert.deepEqual(byName.write.steps, ['docmanager:save']);
  assert.deepEqual(byName.wq.steps, ['docmanager:save', 'application:close']);
  assert.deepEqual(byName.quit.steps, ['application:close']);
  for (const c of EX_COMMANDS) for (const s of c.steps) assert.match(s, /^(docmanager|application):/);
});

test('the eight Go Dev Studio commands use its stable ids', () => {
  assert.deepEqual(GO_COMMANDS.map(g => g.name), ['GoCreate', 'GoComplete', 'GoInspect', 'GoRefactor', 'GoTest', 'GoDebug', 'GoModules', 'GoDatabase']);
  assert.ok(GO_COMMANDS.every(g => /^godev:[a-z-]+$/.test(g.command)));
});

test(':s parsing: ranges, delimiters, flags', () => {
  assert.deepEqual(parseSubstitute('%s/a/b/g', 3, 10), { from: 1, to: 10, pattern: 'a', replacement: 'b', flags: 'g' });
  assert.deepEqual(parseSubstitute('2,4s#x/y#z#gc', 1, 10), { from: 2, to: 4, pattern: 'x/y', replacement: 'z', flags: 'gc' });
  assert.deepEqual(parseSubstitute('s/a\\/b/c/', 5, 10), { from: 5, to: 5, pattern: 'a\\/b', replacement: 'c', flags: '' });
  assert.equal(parseSubstitute('w', 1, 10), null);
  assert.equal(parseSubstitute("'<,'>s/a/b/", 1, 10), null, 'visual range without a selection is left to the engine');
});

test('replacement syntax and preview counts', () => {
  assert.equal(jsReplacement('[\\1]&\\&$'), '[$1]$&&$$');
  const doc = 'uno dos uno\ndos\nuno uno uno';
  const p = preview(doc, parseSubstitute('%s/uno/1/g', 1, 3)!, false);
  assert.equal(p.matches, 5);
  assert.deepEqual(p.lines.map(l => [l.line, l.after]), [[1, '1 dos 1'], [3, '1 1 1']]);
  assert.equal(preview(doc, parseSubstitute('%s/uno/1/', 1, 3)!, false).matches, 2, 'without g: one per line');
  assert.ok(preview(doc, parseSubstitute('%s/(/x/g', 1, 3)!, false).error, 'invalid regexps are reported, not thrown');
});
