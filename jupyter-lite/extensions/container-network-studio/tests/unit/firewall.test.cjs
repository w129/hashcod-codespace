const assert = require('assert/strict');
const rule = (id, o) => ({ id, direction: 'ingress', protocol: 'tcp', source: 'any', destination: 'any', action: 'allow', priority: 100, enabled: true, ...o });
module.exports = {
  'rule creation errors per field': ({ load }) => {
    const { ruleErrors } = load('core/firewall');
    assert.deepEqual(ruleErrors(rule('a', {})), {});
    const e = ruleErrors(rule('b', { source: '10.0.0.0/33', destinationPort: '70000', protocol: 'tcp' }));
    assert.ok(e.source && e.destinationPort);
    assert.ok(ruleErrors(rule('c', { protocol: 'icmp', destinationPort: '80' })).destinationPort);
    assert.ok(ruleErrors(rule('d', { source: '10.0.0.1', destination: 'fd00::1' })).destination);
  },
  'policy evaluation follows priority, then order, then default': ({ load }) => {
    const { evaluate } = load('core/firewall');
    const rules = [rule('late-allow', { priority: 50, destinationPort: '80' }), rule('deny-web', { action: 'deny', priority: 10, destination: '10.0.0.0/24', destinationPort: '80-90' })];
    const f = { direction: 'ingress', protocol: 'tcp', source: '192.168.1.5', destination: '10.0.0.7', destinationPort: 80 };
    assert.equal(evaluate(rules, 'allow', f).rule.id, 'deny-web');
    assert.equal(evaluate(rules, 'deny', { ...f, destination: '10.1.0.7' }).rule.id, 'late-allow');
    assert.equal(evaluate(rules, 'deny', { ...f, destinationPort: 22 }).action, 'deny');
    assert.equal(evaluate(rules, 'deny', { ...f, destinationPort: 22 }).rule, null);
    assert.equal(evaluate([rule('off', { enabled: false, action: 'deny' })], 'allow', f).action, 'allow', 'disabled rules do not count');
    assert.equal(evaluate([rule('udp', { protocol: 'udp', action: 'deny' })], 'allow', f).action, 'allow');
  },
  'contradictions, redundant and shadowed rules, risks': ({ load }) => {
    const { analyze } = load('core/firewall');
    const issues = analyze([
      rule('a', { priority: 10, destination: '10.0.0.0/24' }),
      rule('b', { priority: 20, destination: '10.0.0.5', destinationPort: '80' }),
      rule('c', { priority: 30, action: 'deny', destination: '10.0.0.6' }),
      rule('d', { priority: 40, action: 'deny', destination: '10.0.0.0/16' }),
      rule('e', { priority: 40, destination: '10.1.0.0/16' }),
      rule('ssh', { priority: 5, destination: '172.16.0.0/12', destinationPort: '22' }),
    ], 'allow');
    const k = id => issues.filter(i => i.rule === id).map(i => i.kind);
    assert.deepEqual(k('b'), ['redundant']);
    assert.deepEqual(k('c'), ['shadowed']);
    assert.ok(k('d').includes('contradiction'));
    assert.ok(k('ssh').includes('risk'));
    assert.ok(analyze([rule('x', { protocol: 'any' })], 'allow').some(i => i.id === 'CNS-FW-005'));
  },
  'compare before applying': ({ load }) => {
    const { diff } = load('core/firewall');
    const before = { defaultAction: 'allow', rules: [rule('a', {}), rule('b', {})] };
    const after = { defaultAction: 'deny', rules: [rule('a', { action: 'deny' }), rule('c', {})] };
    const d = diff(before, after);
    assert.deepEqual([d.added.map(r => r.id), d.removed.map(r => r.id), d.changed.map(c => c.fields), d.defaultChanged], [['c'], ['b'], [['action']], true]);
  },
  'simulation mode is explicit: the CNI firewall plugin takes no rules': ({ load }) => {
    const { cniFirewallHint } = load('core/firewall');
    const h = cniFirewallHint([], 'deny');
    assert.equal(h.ingressPolicy, 'isolated'); assert.match(h.note, /no recibe reglas/);
  },
};
