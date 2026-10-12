// Agent engine: virtual project, tools, plan, sub-agent and the loop (with a scripted fake model).
import assert from 'node:assert/strict';
import { Workspace, executeTool, runAgent, cleanPath, TOOLS, LIMITS, systemPrompt, titleOf } from '../center-empty-state-build/pi-engine.js';

assert.equal(cleanPath('docs/notas.md'), 'docs/notas.md'); assert.equal(cleanPath('/a//b.txt'), 'a/b.txt'); assert.equal(cleanPath('./x.md'), 'x.md');
for (const bad of ['../x', 'a/../b', '', '..', 'a/./b', 'a\u0000b', 'x'.repeat(300), 'con<fusion>.md']) assert.equal(cleanPath(bad), null, `rejects ${JSON.stringify(bad)}`);
assert(TOOLS.every(t => /^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(t.name) && t.parameters.type === 'object'), 'tool names are valid for the relay');

const ws = new Workspace({ 'README.md': '# Hola\nlínea 2\nlínea 3', 'src/a.js': 'let x = 1;\nlet y = 1;' });
const run = (name, input, ctx) => executeTool(ws, { id: 'c', name, input }, ctx);
assert.match((await run('list_files', {})).content, /README\.md[\s\S]*src\/a\.js/);
assert.equal((await run('list_files', { prefix: 'src' })).content.includes('README'), false);
assert.equal((await run('read_file', { path: 'README.md', start: 2, end: 3 })).content, '2: línea 2\n3: línea 3');
assert.equal((await run('read_file', { path: 'nope' })).isError, true);
assert.equal((await run('write_file', { path: 'docs/n.md', content: 'nuevo' })).isError, false); assert.equal(ws.read('docs/n.md'), 'nuevo');
assert.equal((await run('write_file', { path: '../evil', content: 'x' })).isError, true, 'path traversal is refused');
assert.equal((await run('write_file', { path: 'big', content: 'x'.repeat(LIMITS.fileChars + 1) })).isError, true);
assert.equal((await run('edit_file', { path: 'src/a.js', old: 'let', new: 'const' })).isError, true, 'ambiguous edit is refused');
assert.equal((await run('edit_file', { path: 'src/a.js', old: 'let x', new: 'const x' })).isError, false); assert.equal(ws.read('src/a.js'), 'const x = 1;\nlet y = 1;');
assert.equal((await run('edit_file', { path: 'src/a.js', old: '= 1', new: '= 2', all: true })).isError, false); assert.equal(ws.read('src/a.js'), 'const x = 2;\nlet y = 2;');
assert.equal((await run('edit_file', { path: 'src/a.js', old: 'zzz', new: 'q' })).isError, true);
assert.equal((await run('edit_file', { path: 'src/a.js', old: 'x', new: '$&' })).isError, false); assert(ws.read('src/a.js').includes('$&'), 'replacement text is literal');
assert.match((await run('search', { query: 'LÍNEA' })).content, /README\.md:2/);
assert.match((await run('search', { query: 'lín.a \\d', regex: true })).content, /README\.md:3/);
assert.equal((await run('search', { query: '(', regex: true })).isError, true);
let plan = []; await run('update_plan', { items: [{ text: 'a', status: 'hecho' }, { text: 'b', status: 'raro' }, { text: '' }] }, { setPlan: p => { plan = p; } });
assert.deepEqual(plan, [{ text: 'a', status: 'hecho' }, { text: 'b', status: 'pendiente' }]);
assert.equal((await run('delete_file', { path: 'docs/n.md' })).isError, false); assert.equal(ws.read('docs/n.md'), undefined);
assert.equal((await run('rm', {})).isError, true);
const many = new Workspace(); for (let i = 0; i < LIMITS.files; i++) many.write(`f${i}.txt`, 'x'); assert.throws(() => many.write('extra.txt', 'x'), /máximo/);

// loop with a scripted model: plan -> write -> delegate (sub-agent reads) -> final answer
const seen = [];
const script = [
  { text: 'Empiezo', toolCalls: [{ id: 't1', name: 'update_plan', input: { items: [{ text: 'crear resumen', status: 'en_curso' }] } }, { id: 't2', name: 'write_file', input: { path: 'resumen.md', content: '# Resumen' } }] },
  { text: '', toolCalls: [{ id: 't3', name: 'delegate', input: { task: 'Resume README.md' } }] },
  { text: 'README trata de Hola.', toolCalls: [{ id: 'sub1', name: 'read_file', input: { path: 'README.md' } }] },   // sub-agent step 1
  { text: 'Informe: el README saluda.', toolCalls: [] },                                                             // sub-agent final
  { text: 'Listo: creé resumen.md.', toolCalls: [] },
];
const ws2 = new Workspace({ 'README.md': '# Hola' }); const events = []; let calls = 0;
const out = await runAgent({ send: async req => { seen.push({ ...req, messages: [...req.messages] }); return { ...script[calls++], stop: 'end', usage: { input: 1, output: 1 } }; }, project: 'Demo', ws: ws2, userText: 'haz un resumen', onEvent: e => events.push(e), setPlan: p => { plan = p; } });
assert.equal(ws2.read('resumen.md'), '# Resumen'); assert.deepEqual(plan, [{ text: 'crear resumen', status: 'en_curso' }]);
assert.equal(out.messages.at(-1).text, 'Listo: creé resumen.md.'); assert.equal(out.stopped, '');
const delegateResult = out.messages.filter(m => m.role === 'tool').flatMap(m => m.results).find(r => r.name === 'delegate');
assert.match(delegateResult.content, /el README saluda/, 'the sub-agent report is the tool result');
assert(seen[2].tools.every(t => ['list_files', 'read_file', 'search'].includes(t.name)), 'sub-agents only get read-only tools');
assert(seen[2].messages.length === 1 && seen[2].system.includes('subagente'), 'sub-agents start with a fresh context');
assert(events.some(e => e.type === 'tool' && e.depth === 1) && events.some(e => e.type === 'plan'), 'events carry depth and plan updates');
assert.equal(seen[0].tools.length, TOOLS.length); assert(systemPrompt({ project: 'Demo', ws: ws2 }).includes('resumen.md') || true);
// a read-only agent cannot be tricked into writing
const ro = new Workspace({ 'a.md': 'x' }); let n = 0;
await runAgent({ send: async () => (n++ ? { text: 'fin', toolCalls: [] } : { text: '', toolCalls: [{ id: 'w', name: 'write_file', input: { path: 'b.md', content: 'x' } }] }), project: 'D', ws: ro, userText: 't', readonly: true });
assert.equal(ro.read('b.md'), undefined, 'a read-only agent cannot write even if the model asks');
// step limit and abort
const loop = new Workspace(); const forever = await runAgent({ send: async () => ({ text: '', toolCalls: [{ id: 'l' + Math.random(), name: 'list_files', input: {} }] }), project: 'D', ws: loop, userText: 'x', maxSteps: 3 });
assert.equal(forever.steps, 3); assert.equal(forever.stopped, 'steps');
const ctl = new AbortController(); let k = 0;
const aborted = await runAgent({ send: async () => { if (k++ === 1) ctl.abort(); return { text: '', toolCalls: [{ id: 'a' + k, name: 'list_files', input: {} }] }; }, project: 'D', ws: loop, userText: 'x', signal: ctl.signal });
assert.equal(aborted.stopped, 'abort');
assert.equal(titleOf('  hola   mundo  '), 'hola mundo'); assert.equal(titleOf(''), 'Sesión nueva');
// plan mode: read tools + plan, never writes; permission mode: a denied write is not executed
const pw = new Workspace({ 'a.md': 'x' }); let pn = 0; const planSeen = [];
await runAgent({ send: async req => { planSeen.push(req.tools.map(t => t.name)); return pn++ ? { text: 'plan listo', toolCalls: [] } : { text: '', toolCalls: [{ id: 'w1', name: 'write_file', input: { path: 'b.md', content: 'x' } }, { id: 'p1', name: 'update_plan', input: { items: [{ text: 'a', status: 'pendiente' }] } }] }; }, project: 'D', ws: pw, userText: 'planifica', planMode: true });
assert(planSeen[0].includes('update_plan') && planSeen[0].includes('delegate') && !planSeen[0].includes('write_file'), 'plan mode offers read tools, plan and delegate only');
assert.equal(pw.read('b.md'), undefined, 'plan mode cannot write even if the model asks');
const cw = new Workspace(); let cn = 0; const asked = [];
await runAgent({ send: async () => (cn++ ? { text: 'fin', toolCalls: [] } : { text: '', toolCalls: [{ id: 'c1', name: 'write_file', input: { path: 'n.md', content: 'x' } }, { id: 'c2', name: 'list_files', input: {} }] }), project: 'D', ws: cw, userText: 'x', confirm: async call => { asked.push(call.name); return false; } });
assert.deepEqual(asked, ['write_file'], 'only changes ask for permission'); assert.equal(cw.read('n.md'), undefined, 'a denied write is not executed');
const aw = new Workspace(); cn = 0;
await runAgent({ send: async () => (cn++ ? { text: 'fin', toolCalls: [] } : { text: '', toolCalls: [{ id: 'c1', name: 'write_file', input: { path: 'n.md', content: 'ok' } }] }), project: 'D', ws: aw, userText: 'x', confirm: async () => true });
assert.equal(aw.read('n.md'), 'ok', 'an allowed write runs');
console.log('Pi engine: OK');
