// CNI templates of the editor (and examples/): one per plugin family of containernetworking/plugins v1.9.0, all accepted by the
// studio's validator and by the official libcni (tests/unit).
const T = (o: unknown) => JSON.stringify(o, null, 2) + '\n';
export const TEMPLATES: Record<string, { label: string; text: string }> = {
  'bridge-portmap': { label: 'Bridge + portmap (host-local)', text: T({ cniVersion: '1.0.0', name: 'studio-network', plugins: [{ type: 'bridge', bridge: 'cni0', isGateway: true, ipMasq: true, ipam: { type: 'host-local', ranges: [[{ subnet: '10.88.0.0/16' }]], routes: [{ dst: '0.0.0.0/0' }] } }, { type: 'portmap', capabilities: { portMappings: true } }] }) },
  'dual-stack': { label: 'Bridge doble pila + firewall', text: T({ cniVersion: '1.0.0', name: 'dual-stack', plugins: [{ type: 'bridge', bridge: 'cni1', isGateway: true, ipMasq: true, ipam: { type: 'host-local', ranges: [[{ subnet: '10.89.0.0/24' }], [{ subnet: 'fd00:89::/64' }]] } }, { type: 'firewall', backend: 'iptables' }, { type: 'portmap', capabilities: { portMappings: true } }] }) },
  macvlan: { label: 'MACVLAN (bridge) + DHCP', text: T({ cniVersion: '1.0.0', name: 'lan', plugins: [{ type: 'macvlan', master: 'eth0', mode: 'bridge', ipam: { type: 'dhcp' } }] }) },
  ipvlan: { label: 'IPvLAN l2 + host-local', text: T({ cniVersion: '1.0.0', name: 'ipvlan-net', plugins: [{ type: 'ipvlan', master: 'eth0', mode: 'l2', ipam: { type: 'host-local', ranges: [[{ subnet: '192.168.50.0/24', rangeStart: '192.168.50.100', rangeEnd: '192.168.50.199', gateway: '192.168.50.1' }]] } }] }) },
  ptp: { label: 'Punto a punto + bandwidth', text: T({ cniVersion: '1.0.0', name: 'ptp-net', plugins: [{ type: 'ptp', ipMasq: true, ipam: { type: 'host-local', ranges: [[{ subnet: '10.90.0.0/24' }]] } }, { type: 'bandwidth', ingressRate: 10000000, ingressBurst: 1000000, egressRate: 10000000, egressBurst: 1000000 }] }) },
  vlan: { label: 'VLAN 802.1Q + static', text: T({ cniVersion: '1.0.0', name: 'vlan100', plugins: [{ type: 'vlan', master: 'eth0', vlanId: 100, ipam: { type: 'static', addresses: [{ address: '10.100.0.10/24', gateway: '10.100.0.1' }] } }] }) },
  'host-device': { label: 'Host device', text: T({ cniVersion: '1.0.0', name: 'hostdev', plugins: [{ type: 'host-device', device: 'eth1', ipam: { type: 'static', addresses: [{ address: '172.16.5.20/24' }] } }] }) },
  loopback: { label: 'Loopback', text: T({ cniVersion: '1.0.0', name: 'lo', plugins: [{ type: 'loopback' }] }) },
};

