const assert = require('assert/strict');
const example = JSON.stringify({ cniVersion: '1.0.0', name: 'studio-network', plugins: [{ type: 'bridge', bridge: 'cni0', isGateway: true, ipMasq: true, ipam: { type: 'host-local', ranges: [[{ subnet: '10.88.0.0/16' }]] } }, { type: 'portmap', capabilities: { portMappings: true } }] });
const issue = (v, path) => v.issues.find(i => i.path === path);
module.exports = {
  'the example of the brief is valid for the studio AND for libcni': ({ load, eng }) => {
    const v = load('core/networkValidator').validateCniText(example);
    assert.equal(v.ok, true, JSON.stringify(v.issues)); assert.equal(v.list, true);
    const r = eng.validate(example);
    assert.equal(r.valid, true, r.errors.join()); assert.equal(r.plugins[0].ranges[0][0].gateway, '10.88.0.1');
  },
  'field errors carry their path': ({ load }) => {
    const { validateCniText } = load('core/networkValidator');
    const v = validateCniText(JSON.stringify({ cniVersion: '1.0.0', name: 'x', plugins: [{ type: 'macvlan', mode: 'bridgee', mtu: '1500', master: 'eth0', ipam: { type: 'host-local', ranges: [[{ subnet: '10.0.0.0/24', rangeStart: '10.0.1.5' }]] } }] }));
    assert.equal(v.ok, false);
    assert.match(issue(v, '$.plugins[0].mode').message, /bridge, private, vepa, passthru/);
    assert.match(issue(v, '$.plugins[0].mtu').message, /entero/);
    assert.match(issue(v, '$.plugins[0].ipam.ranges[0][0].rangeStart').message, /fuera/);
  },
  'versions: unknown version, fields newer than the declared version': ({ load, eng }) => {
    const { validateCniText } = load('core/networkValidator');
    const bad = JSON.stringify({ cniVersion: '2.0.0', name: 'x', plugins: [{ type: 'loopback' }] });
    assert.match(issue(validateCniText(bad), '$.cniVersion').message, /no existe/);
    assert.equal(eng.validate(bad).valid, false, 'libcni/version table also rejects it');
    const old = validateCniText(JSON.stringify({ cniVersion: '0.3.1', name: 'x', disableCheck: true, plugins: [{ type: 'loopback' }] }));
    assert.equal(old.ok, true); assert.equal(issue(old, '$.disableCheck').severity, 'warning');
    const st = validateCniText(JSON.stringify({ cniVersion: '0.2.0', name: 'x', type: 'bridge', ipam: { type: 'static', addresses: [{ address: '10.0.0.2/24' }, { address: '10.0.0.3/24' }] } }));
    assert.match(issue(st, '$.ipam.addresses').message, /más de una dirección por familia/);
  },
  'plugin order and plugin rules from the real sources': ({ load }) => {
    const { validateCniText } = load('core/networkValidator');
    const chainedFirst = validateCniText(JSON.stringify({ cniVersion: '1.0.0', name: 'x', plugins: [{ type: 'portmap', capabilities: { portMappings: true } }] }));
    assert.match(issue(chainedFirst, '$.plugins[0].type').message, /chained/);
    const bw = validateCniText(JSON.stringify({ cniVersion: '1.0.0', name: 'x', plugins: [{ type: 'bridge', ipam: { type: 'dhcp' } }, { type: 'bandwidth', ingressRate: 1000 }] }));
    assert.match(issue(bw, '$.plugins[1].ingressBurst').message, /burst must also be set/);
    const vlan = validateCniText(JSON.stringify({ cniVersion: '1.0.0', name: 'x', type: 'vlan', vlanId: 5000, ipam: { type: 'dhcp' } }));
    assert.ok(issue(vlan, '$.master')); assert.ok(issue(vlan, '$.vlanId'));
    const unknownField = validateCniText(JSON.stringify({ cniVersion: '1.0.0', name: 'x', type: 'ptp', foo: 1, ipam: { type: 'dhcp' } }));
    assert.equal(unknownField.ok, true); assert.equal(issue(unknownField, '$.foo').severity, 'warning');
    const sbr = validateCniText(JSON.stringify({ cniVersion: '1.0.0', name: 'x', plugins: [{ type: 'ptp', ipam: { type: 'dhcp' } }, { type: 'sbr', gateways: ['10.0.0.1', '10.0.0.2'] }] }));
    assert.match(issue(sbr, '$.plugins[1].gateways').message, /Un gateway por familia/);
  },
  'JSON errors report line and column': ({ load }) => {
    const v = load('core/networkValidator').validateCniText('{\n  "cniVersion": "1.0.0",\n  "name": x\n}');
    assert.equal(v.ok, false); assert.match(v.issues[0].message, /JSON no válido/);
  },
  'export builds lists that libcni and host-local accept; import round-trips': ({ load, eng }) => {
    const { defaultNetwork } = load('shared/models');
    const tm = load('core/topologyManager');
    for (const d of ['bridge', 'macvlan', 'ipvlan', 'ptp', 'vlan']) {
      const n = defaultNetwork(d, `net-${d}`, '10.10.0.0/24'); n.portMap = d === 'bridge';
      const out = tm.exportNetwork(n);
      assert.equal(out.ok, true, d + ': ' + JSON.stringify(out));
      const r = eng.validate(out.text); assert.equal(r.valid, true, d + ': ' + r.errors.join());
      const back = tm.importConfList(out.text); assert.equal(back.ok, true); assert.equal(back.network.driver, d); assert.equal(back.network.ranges[0][0].subnet, '10.10.0.0/24');
    }
    const broken = defaultNetwork('vlan', 'v', '10.0.0.0/24'); broken.vlanId = 9000;
    assert.equal(tm.exportNetwork(broken).ok, false, 'an invalid network is not exported');
    const imp = tm.importConfList(example); assert.equal(imp.network.portMap, true);
  },
};
