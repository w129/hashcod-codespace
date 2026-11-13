const assert = require('assert/strict');
module.exports = {
  'IPv4 validation': ({ load }) => {
    const { parseIP } = load('core/ip');
    for (const ok of ['10.0.0.1', '0.0.0.0', '255.255.255.255', '192.168.1.10']) assert.equal(parseIP(ok).family, 4, ok);
    for (const bad of ['256.1.1.1', '10.0.0', '10.0.0.1.2', '010.0.0.1x', '', ' ', '10.0.0.1/24', 'abc', '1e1.0.0.1', '0x0a.0.0.1']) assert.equal(parseIP(bad), null, bad);
  },
  'IPv6 validation and canonical form': ({ load }) => {
    const { parseIP } = load('core/ip');
    assert.equal(parseIP('FD00:0:0:0::1').text, 'fd00::1');
    assert.equal(parseIP('::1').family, 6);
    assert.equal(parseIP('::ffff:10.0.0.1').family, 6);
    for (const bad of ['fd00:::1', 'fd00::1::2', 'gggg::1', '12345::', 'fe80::1%eth0', '1:2:3:4:5:6:7:8:9']) assert.equal(parseIP(bad), null, bad);
  },
  'CIDR arithmetic': ({ load }) => {
    const { parseCIDR, usableRange, splitCIDR, cidrOverlaps, cidrContains, parseIP, formatIP } = load('core/ip');
    const c = parseCIDR('10.88.0.0/16');
    assert.equal(c.size, 65536n); assert.equal(formatIP(c.last, 4), '10.88.255.255');
    const u = usableRange(c); assert.equal(formatIP(u.first, 4), '10.88.0.1'); assert.equal(formatIP(u.last, 4), '10.88.255.254'); assert.equal(u.count, 65534n);
    assert.equal(parseCIDR('10.0.0.5/24').hostBitsSet, true); assert.equal(parseCIDR('10.0.0.5/24').text, '10.0.0.0/24');
    assert.equal(parseCIDR('10.0.0.0/33'), null); assert.equal(parseCIDR('fd00::/129'), null); assert.equal(parseCIDR('10.0.0.0'), null);
    assert.equal(usableRange(parseCIDR('10.0.0.0/31')), null);
    const v6 = parseCIDR('fd00:1::/64'); assert.equal(v6.size, 1n << 64n); assert.equal(formatIP(usableRange(v6).last, 6), 'fd00:1::ffff:ffff:ffff:ffff');
    assert.deepEqual(splitCIDR(parseCIDR('10.0.0.0/24'), 26).map(x => x.text), ['10.0.0.0/26', '10.0.0.64/26', '10.0.0.128/26', '10.0.0.192/26']);
    assert.equal(cidrOverlaps(parseCIDR('10.0.0.0/24'), parseCIDR('10.0.0.128/25')), true);
    assert.equal(cidrOverlaps(parseCIDR('10.0.0.0/25'), parseCIDR('10.0.0.128/25')), false);
    assert.equal(cidrOverlaps(parseCIDR('10.0.0.0/8'), parseCIDR('fd00::/8')), false, 'families never overlap');
    assert.equal(cidrContains(parseCIDR('fd00::/64'), parseIP('fd00::abcd')), true);
  },
  'MAC and interface names': ({ load }) => {
    const { isMAC, isIfName } = load('core/ip');
    assert.ok(isMAC('02:42:ac:11:00:02')); assert.ok(isMAC('02-42-AC-11-00-02')); assert.ok(!isMAC('02:42-ac:11:00:02')); assert.ok(!isMAC('02:42:ac:11:00'));
    assert.ok(isIfName('eth0')); assert.ok(!isIfName('a-very-long-interface')); assert.ok(!isIfName('et h0')); assert.ok(!isIfName('a/b'));
  },
};
