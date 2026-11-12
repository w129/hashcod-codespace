import assert from 'assert';
import { DEFAULTS, DEFAULT_MAPPINGS, enabledFor, normalize } from '../src/settings/defaults';
import { expandLeader, parseVimrc, safeRhs, validKeys } from '../src/settings/keymapParser';

declare const test: (name: string, fn: () => void) => void;

test('defaults: Vim starts off, all Go tools mapped', () => {
  assert.equal(DEFAULTS.enabled, false);
  assert.equal(DEFAULT_MAPPINGS.filter(m => m.target.startsWith('godev:')).length, 8);
});

test('normalize drops malformed values and clamps numbers', () => {
  const s = normalize({ leaderKey: 'X' as never, macroKeyLimit: 5, substitutePreviewThreshold: -3, mappings: [{ mode: 'normal', keys: 'x', action: 'keys', target: 'dd' }, { mode: 'bogus', keys: 'y', action: 'keys', target: 'p' } as never], languages: [] as never });
  assert.equal(s.leaderKey, 'Space');
  assert.equal(s.macroKeyLimit, 100);
  assert.equal(s.substitutePreviewThreshold, 1);
  assert.equal(s.mappings.length, 1);
  assert.deepEqual(s.languages, {});
});

test('enabledFor: global switch and per-extension switches', () => {
  const on = normalize({ enabled: true, languages: { '.md': false } });
  assert.equal(enabledFor(on, 'a/b/main.go'), true);
  assert.equal(enabledFor(on, 'notas.MD'), false);
  assert.equal(enabledFor(on, 'Notebook.ipynb'), true);
  assert.equal(enabledFor(normalize({ enabled: false }), 'main.go'), false);
});

test('leader expansion and key validation', () => {
  assert.equal(expandLeader('<leader>gt', 'Space'), '<Space>gt');
  assert.equal(expandLeader('<Leader>w', ','), ',w');
  assert.ok(validKeys('<C-w>j') && validKeys('gT') && validKeys('<Space>p'));
  assert.ok(!validKeys('') && !validKeys('<NotAKey>'));
});

test('safe right-hand sides: no system commands', () => {
  for (const ok of ['dd', ':w<CR>', ':%s/a/b/g<CR>', ':GoTest<CR>', ':VmsRun godev:test-lab<CR>', 'ciw']) assert.ok(safeRhs(ok), ok);
  for (const bad of [':!rm -rf /<CR>', ':call system("x")<CR>', ':source ~/.vimrc<CR>', '<Cmd>lua x()<CR>', ':r !ls<CR>', ':autocmd X<CR>', ':python print(1)<CR>', ':exe "x"<CR>']) assert.ok(!safeRhs(bad), bad);
});

test('.vimrc subset: mappings, leader, set; everything else refused with a reason', () => {
  const p = parseVimrc([
    '" comentario',
    'let mapleader = ","',
    'nnoremap <leader>w :w<CR>',
    'nmap <leader>t :VmsRun godev:test-lab<CR>',
    'inoremap jk <Esc>',
    'set relativenumber nonumber',
    'set ignorecase',
    'nnoremap <leader>x :!rm -rf /<CR>',
    'autocmd BufWrite * !make',
    'source ~/.vimrc.local',
  ].join('\n'));
  assert.equal(p.leader, ',');
  assert.deepEqual(p.mappings.map(m => [m.mode, m.keys, m.action, m.target]), [
    ['normal', '<leader>w', 'keys', ':w<CR>'], ['normal', '<leader>t', 'command', 'godev:test-lab'], ['insert', 'jk', 'keys', '<Esc>']]);
  assert.deepEqual(p.options, [{ name: 'relativenumber', value: true }, { name: 'number', value: false }]);
  assert.deepEqual(p.ignored.map(i => i.line), [7, 8, 9, 10]);
  assert.match(p.ignored[1].reason, /no se permiten/);
});
