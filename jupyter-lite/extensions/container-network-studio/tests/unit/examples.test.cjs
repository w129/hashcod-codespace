const assert = require('assert/strict'), fs = require('fs'), path = require('path');
const ex = path.join(__dirname, '..', '..', 'examples');
module.exports = {
  'every example CNI list validates with the studio and with libcni': ({ load, eng }) => {
    const { validateCniText } = load('core/networkValidator');
    const files = fs.readdirSync(path.join(ex, 'cni'));
    assert.ok(files.length >= 10);
    for (const f of files) {
      const text = fs.readFileSync(path.join(ex, 'cni', f), 'utf8');
      const v = validateCniText(text); assert.equal(v.ok, true, f + ': ' + JSON.stringify(v.issues));
      const r = eng.validate(text); assert.equal(r.valid, true, f + ': ' + r.errors.join());
    }
  },
  'example topologies load, validate and simulate': async ({ load, eng }) => {
    const tm = load('core/topologyManager'), { validateTopology } = load('core/networkValidator'), sim = load('core/simulationEngine');
    for (const f of fs.readdirSync(ex).filter(f => f.endsWith('.cnsnet.json'))) {
      const d = tm.deserialize(fs.readFileSync(path.join(ex, f), 'utf8')); assert.equal(d.ok, true, f);
      assert.deepEqual(validateTopology(d.topology).filter(x => x.severity === 'error'), [], f);
      const s = await sim.simulateAddresses(d.topology, eng);
      assert.ok(s.leases.some(l => l.addresses.length), f + ' gets simulated addresses');
      if (f.startsWith('web')) {
        assert.equal(sim.trace(d.topology, s, 'api', 'db', 'tcp', 5432).verdict, 'reachable');
        assert.equal(sim.trace(d.topology, s, 'web', 'db', 'tcp', 5432).verdict, 'blocked', 'db only reachable from backend');
        assert.equal(sim.tracePortMapping(d.topology, s, 8443, 'tcp').verdict, 'reachable');
      }
      if (f.startsWith('lan')) assert.equal(s.leases.find(l => l.container === 'nas').addresses[0], '192.168.10.210/24');
    }
  },
};
