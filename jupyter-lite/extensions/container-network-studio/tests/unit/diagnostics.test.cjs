const assert = require('assert/strict');
const f = (id, severity, component, category = 'ip') => ({ id, severity, category, component, message: 'm|x', origin: 'simulation' });
module.exports = {
  'runs: real time, classification, comparison, JSON and Markdown export': ({ load }) => {
    const d = load('core/diagnostics');
    const t0 = Date.now() - 5;
    const r1 = d.makeRun([f('CNS-IP-004', 'error', 'a ↔ b'), f('CNS-FW-003', 'warning', 'r1', 'firewall')], t0, 'test');
    assert.ok(Math.abs(Date.parse(r1.at) - Date.now()) < 2000, 'real execution date'); assert.ok(r1.durationMs >= 0);
    assert.deepEqual(r1.summary, { error: 1, warning: 1, info: 0 });
    assert.deepEqual(Object.keys(d.byCategory(r1.findings)).sort(), ['firewall', 'ip']);
    const r2 = d.makeRun([f('CNS-FW-003', 'warning', 'r1', 'firewall'), f('CNS-CON-001', 'warning', 'web', 'connectivity')], Date.now(), 'test');
    const c = d.compare(r1, r2);
    assert.deepEqual([c.fixed.map(x => x.id), c.added.map(x => x.id), c.kept.map(x => x.id)], [['CNS-IP-004'], ['CNS-CON-001'], ['CNS-FW-003']]);
    const json = JSON.parse(d.toJSON(r1, 'Prueba')); assert.equal(json.schema, 'hashcod.cns/diagnostics'); assert.equal(json.findings.length, 2);
    const md = d.toMarkdown(r1, 'Prueba'); assert.match(md, /\| error \| CNS-IP-004 \|/); assert.match(md, /m\\\|x/, 'pipes escaped'); assert.match(md, /no prueba que la red sea segura/);
    for (const x of r1.findings) assert.ok(d.CATALOG[x.id], 'stable id in the catalogue: ' + x.id);
  },
  'monitor: simulated samples are labelled, buffer is bounded': ({ load }) => {
    const mt = load('core/metrics'), m = load('shared/models');
    const t = m.emptyTopology(); const net = m.defaultNetwork('bridge', 'n', '10.0.0.0/24'); net.bandwidth = { ingressRate: 1000000, ingressBurst: 1, egressRate: 1000000, egressBurst: 1 }; t.networks.push(net);
    const src = new mt.SimulatedSource(t, [{ container: 'web', containerId: 'w', ifName: 'eth0', network: 'n', networkId: net.id, addresses: ['10.0.0.2/24'], gateways: [], source: 'host-local', origin: 'simulation' }]);
    return src.sample(1000).then(s => {
      assert.equal(s[0].origin, 'simulation'); assert.ok(s[0].rxBps <= 1000000, 'bounded by the bandwidth limit');
      const b = new mt.SampleBuffer(3); b.push([...s, ...s, ...s, ...s]); assert.equal(b.size, 3);
      assert.equal(mt.formatBps(2500000), '2.5 Mb/s');
    });
  },
  'engine capabilities are honest': ({ eng }) => {
    const c = eng.capabilities();
    assert.equal(c.runtime.canExecutePlugins, false); assert.equal(c.runtime.os, 'js'); assert.ok(c.versions.includes('1.1.0'));
  },
};
