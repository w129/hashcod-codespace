// Writes examples/ (topologies built with the studio's own model, the CNI lists they export, and the editor templates) and
// schemas/ (JSON Schemas). tests/unit/examples.test.cjs checks every example with the studio and with the official libcni.
const ts = require('typescript'), fs = require('fs'), path = require('path');
const SRC = path.join(__dirname, '..', 'src'), cache = new Map();
function load(f) {
  const abs = path.resolve(SRC, f + '.ts'); if (cache.has(abs)) return cache.get(abs).exports;
  const js = ts.transpileModule(fs.readFileSync(abs, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const m = { exports: {} }; cache.set(abs, m);
  new Function('module', 'exports', 'require', js)(m, m.exports, id => id.startsWith('.') ? load(path.relative(SRC, path.resolve(path.dirname(abs), id))) : require(id));
  return m.exports;
}
const m = load('shared/models'), tm = load('core/topologyManager'), sc = load('shared/schemas'), { TEMPLATES } = load('core/templates');
const ex = path.join(__dirname, '..', 'examples'), schemas = path.join(__dirname, '..', 'schemas');
fs.mkdirSync(path.join(ex, 'cni'), { recursive: true }); fs.mkdirSync(schemas, { recursive: true });
let n = 0;
const ids = { s: 0 }; const id = p => `${p}-${++ids.s}`;
function web() {
  const t = m.emptyTopology('Aplicación web de tres capas');
  const front = { ...m.defaultNetwork('bridge', 'frontend', '10.20.0.0/24'), id: id('net'), portMap: true };
  const back = { ...m.defaultNetwork('bridge', 'backend', '10.30.0.0/24'), id: id('net'), bridge: 'cni1', ipMasq: false, isGateway: true, firewall: { backend: 'iptables', ingressPolicy: 'same-bridge' } };
  t.networks.push(front, back);
  t.nodes.push({ id: 'n-front', kind: 'network', networkId: front.id, x: 120, y: 280 }, { id: 'n-back', kind: 'network', networkId: back.id, x: 520, y: 280 });
  for (const [cid, label, image, ports, x] of [['web', 'web', 'nginx:1.27', [80, 443], 40], ['api', 'api', 'example/api:2', [8080], 320], ['db', 'db', 'postgres:17', [5432], 600]]) t.nodes.push({ id: cid, kind: 'container', label, image, interfaces: [], ports, x, y: 40 });
  t.nodes.push({ id: 'inet', kind: 'external', label: 'Internet', address: '1.1.1.1', x: 120, y: 500 });
  tm.attach(t, 'web', 'n-front'); tm.attach(t, 'api', 'n-front'); tm.attach(t, 'api', 'n-back'); tm.attach(t, 'db', 'n-back');
  t.links.push({ id: 'route-inet', source: 'n-front', target: 'inet', kind: 'route' });
  t.portMappings.push({ hostPort: 8443, containerPort: 443, protocol: 'tcp', containerId: 'web' });
  t.firewall = { defaultAction: 'allow', rules: [
    { id: 'db-solo-api', direction: 'ingress', protocol: 'tcp', source: '10.30.0.0/24', destination: '10.30.0.0/24', destinationPort: '5432', action: 'allow', priority: 10, enabled: true, note: 'la base de datos solo desde backend' },
    { id: 'db-resto', direction: 'ingress', protocol: 'tcp', source: 'any', destination: '10.30.0.0/24', destinationPort: '5432', action: 'deny', priority: 20, enabled: true } ] };
  return t;
}
function lan() {
  const t = m.emptyTopology('Contenedores en la LAN (macvlan + VLAN)');
  const mac = { ...m.defaultNetwork('macvlan', 'lan', '192.168.10.0/24'), id: id('net'), ranges: [[{ subnet: '192.168.10.0/24', rangeStart: '192.168.10.200', rangeEnd: '192.168.10.239', gateway: '192.168.10.1' }]] };
  const vl = { ...m.defaultNetwork('vlan', 'vlan200', '10.200.0.0/24'), id: id('net'), vlanId: 200 };
  t.networks.push(mac, vl);
  t.nodes.push({ id: 'n-lan', kind: 'network', networkId: mac.id, x: 120, y: 260 }, { id: 'n-vlan', kind: 'network', networkId: vl.id, x: 460, y: 260 });
  t.nodes.push({ id: 'nas', kind: 'container', label: 'nas', interfaces: [], ports: [445], x: 60, y: 40 }, { id: 'cam', kind: 'container', label: 'camaras', interfaces: [], ports: [554], x: 400, y: 40 });
  tm.attach(t, 'nas', 'n-lan'); tm.attach(t, 'cam', 'n-vlan');
  t.nodes.find(x => x.id === 'nas').interfaces[0].requestedIP = '192.168.10.210';
  return t;
}
for (const [file, t] of [['web-tres-capas', web()], ['lan-macvlan-vlan', lan()]]) {
  t.updatedAt = '2026-11-13T00:00:00.000Z';
  fs.writeFileSync(path.join(ex, `${file}.cnsnet.json`), JSON.stringify(t, null, 2) + '\n'); n++;
  for (const net of t.networks) { const out = tm.exportNetwork(net); if (!out.ok) throw new Error(net.name + ': ' + out.errors.join()); fs.writeFileSync(path.join(ex, 'cni', `${net.name}.conflist`), out.text); n++; }
}
for (const [k, v] of Object.entries(TEMPLATES)) { fs.writeFileSync(path.join(ex, 'cni', `plantilla-${k}.conflist`), v.text); n++; }
fs.writeFileSync(path.join(schemas, 'topology.schema.json'), JSON.stringify(sc.TOPOLOGY_SCHEMA, null, 2) + '\n');
fs.writeFileSync(path.join(schemas, 'diagnostics.schema.json'), JSON.stringify(sc.DIAGNOSTICS_SCHEMA, null, 2) + '\n');
console.log(`${n} ejemplos y 2 esquemas`);
