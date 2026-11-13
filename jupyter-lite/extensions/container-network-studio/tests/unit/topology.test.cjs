const assert = require('assert/strict');
function design(load) {
  const m = load('shared/models'), tm = load('core/topologyManager');
  const t = m.emptyTopology('Prueba');
  const net = m.defaultNetwork('bridge', 'frontend', '10.20.0.0/29'); net.portMap = true;
  const net2 = m.defaultNetwork('bridge', 'backend', '10.30.0.0/24'); net2.bridge = 'cni1';
  t.networks.push(net, net2);
  t.nodes.push({ id: 'n1', kind: 'network', networkId: net.id, x: 0, y: 0 }, { id: 'n2', kind: 'network', networkId: net2.id, x: 0, y: 0 });
  for (const [id, label, ports] of [['web', 'web', [80]], ['api', 'api', [8080]], ['db', 'db', [5432]]]) t.nodes.push({ id, kind: 'container', label, interfaces: [], ports, x: 0, y: 0 });
  tm.attach(t, 'web', 'n1'); tm.attach(t, 'api', 'n1'); tm.attach(t, 'api', 'n2'); tm.attach(t, 'db', 'n2');
  t.nodes.push({ id: 'ext', kind: 'external', label: 'Internet', address: '1.1.1.1', x: 0, y: 0 });
  return { t, m, tm, net, net2 };
}
module.exports = {
  'designer: create nodes, connect, save and load': ({ load }) => {
    const { t, tm } = design(load);
    assert.equal(t.links.length, 4); assert.deepEqual(t.nodes.find(n => n.id === 'api').interfaces.map(i => i.name), ['eth0', 'eth1']);
    assert.equal(tm.attach(t, 'web', 'n1'), null, 'no duplicate attachment');
    const back = tm.deserialize(tm.serialize(t)); assert.equal(back.ok, true); assert.equal(back.topology.networks.length, 2); assert.equal(back.topology.links.length, 4);
    assert.equal(tm.deserialize('{"schema":"otra"}').ok, false); assert.equal(tm.deserialize('nope').ok, false);
    const v0 = tm.deserialize(JSON.stringify({ schema: 'hashcod.cns/topology', version: 0, name: 'x', networks: [], nodes: [], links: [{ id: 'l', source: 'a', target: 'b' }], firewall: [] }));
    assert.equal(v0.ok, true); assert.equal(v0.migrated, true); assert.equal(v0.topology.links[0].kind, 'attachment'); assert.deepEqual(v0.topology.firewall.rules, []);
    tm.removeNode(t, 'n2'); assert.equal(t.networks.length, 1); assert.deepEqual(t.nodes.find(n => n.id === 'api').interfaces.map(i => i.name), ['eth0']);
  },
  'topology validation: overlaps, duplicates, out of range, ports': ({ load }) => {
    const { t, m } = design(load);
    const { validateTopology } = load('core/networkValidator');
    assert.deepEqual(validateTopology(t).filter(f => f.severity === 'error'), []);
    t.networks.push(m.defaultNetwork('bridge', 'frontend', '10.20.0.0/24'));
    t.nodes.find(n => n.id === 'web').interfaces[0].requestedIP = '10.99.0.1';
    t.nodes.find(n => n.id === 'api').interfaces[1].requestedIP = '10.30.0.9';
    t.nodes.find(n => n.id === 'db').interfaces[0].requestedIP = '10.30.0.9';
    t.portMappings.push({ hostPort: 80, containerPort: 80, protocol: 'tcp', containerId: 'web' }, { hostPort: 80, containerPort: 8080, protocol: 'tcp', containerId: 'api' });
    const ids = validateTopology(t).map(f => f.id);
    for (const id of ['CNS-CFG-011', 'CNS-IP-004', 'CNS-IP-007', 'CNS-IP-006', 'CNS-PORT-003']) assert.ok(ids.includes(id), id + ' in ' + ids);
  },
  'simulator: real host-local allocation, exhaustion, requested addresses, DHCP not simulated': async ({ load, eng }) => {
    const { t, net } = design(load);
    const sim = load('core/simulationEngine');
    let r = await sim.simulateAddresses(t, eng);
    const web = r.leases.find(l => l.container === 'web'); assert.equal(web.addresses[0], '10.20.0.2/29'); assert.equal(web.gateways[0], '10.20.0.1'); assert.equal(web.origin, 'simulation');
    assert.equal(r.leases.find(l => l.container === 'api' && l.network === 'frontend').addresses[0], '10.20.0.3/29');
    const tm = load('core/topologyManager');
    for (let i = 0; i < 5; i++) { t.nodes.push({ id: 'x' + i, kind: 'container', label: 'x' + i, interfaces: [], ports: [], x: 0, y: 0 }); tm.attach(t, 'x' + i, 'n1'); }
    r = await sim.simulateAddresses(t, eng);
    assert.ok(r.findings.some(f => f.id === 'CNS-IPAM-002'), 'a /29 runs out: ' + JSON.stringify(r.findings));
    net.ipam = 'dhcp'; r = await sim.simulateAddresses(t, eng);
    assert.match(r.leases.find(l => l.container === 'web').error, /DHCP/);
  },
  'simulator: routes, ports, firewall and external access': async ({ load, eng }) => {
    const { t } = design(load);
    const sim = load('core/simulationEngine');
    const r = await sim.simulateAddresses(t, eng);
    assert.equal(sim.trace(t, r, 'web', 'api', 'tcp', 8080).verdict, 'reachable');
    const noShared = sim.trace(t, r, 'web', 'db', 'tcp', 5432); assert.equal(noShared.verdict, 'blocked'); assert.match(noShared.cause, /redes distintas/);
    t.links.push({ id: 'r1', source: 'n1', target: 'n2', kind: 'route' });
    assert.equal(sim.trace(t, r, 'web', 'db', 'tcp', 5432).verdict, 'reachable');
    assert.equal(sim.trace(t, r, 'web', 'api', 'tcp', 9999).verdict, 'blocked', 'nothing listens on 9999');
    t.firewall.rules.push({ id: 'deny-db', direction: 'ingress', protocol: 'tcp', source: '10.20.0.0/29', destination: '10.30.0.0/24', destinationPort: '5432', action: 'deny', priority: 10, enabled: true });
    const blocked = sim.trace(t, r, 'web', 'db', 'tcp', 5432); assert.equal(blocked.verdict, 'blocked'); assert.match(blocked.cause, /deny-db/);
    assert.equal(sim.trace(t, r, 'web', 'ext', 'tcp', 443).verdict, 'reachable', 'bridge with isGateway + ipMasq goes out');
    t.portMappings.push({ hostPort: 8080, containerPort: 80, protocol: 'tcp', containerId: 'web' });
    assert.equal(sim.tracePortMapping(t, r, 8080, 'tcp').verdict, 'reachable');
    assert.equal(sim.tracePortMapping(t, r, 8081, 'tcp').verdict, 'blocked');
    t.networks[0].firewall = { backend: 'iptables', ingressPolicy: 'isolated' };
    assert.equal(sim.trace(t, r, 'web', 'api', 'tcp', 8080).verdict, 'blocked', 'isolated bridge');
  },
};
