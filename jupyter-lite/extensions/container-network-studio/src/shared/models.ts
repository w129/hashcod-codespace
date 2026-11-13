// The studio's data model. A Topology is a DESIGN: nodes, the logical links between them and the networks they describe. Nothing
// in it is a running container or a real interface; `origin` says where every value came from, so a simulated value is never
// shown as a real one (the runtime adapters fill `origin: 'runtime'` records only from a real runtime answer).
export type Origin = 'design' | 'simulation' | 'runtime';

export type NetworkDriver = 'bridge' | 'macvlan' | 'ipvlan' | 'ptp' | 'vlan' | 'host-device' | 'dummy' | 'loopback';
export type IpamType = 'host-local' | 'static' | 'dhcp' | 'none';
export type Protocol = 'tcp' | 'udp' | 'sctp' | 'icmp' | 'any';

export interface Range { subnet: string; rangeStart?: string; rangeEnd?: string; gateway?: string; }
export interface StaticAddress { address: string; gateway?: string; }
export interface Route { dst: string; gw?: string; }
export interface PortMapping { hostPort: number; containerPort: number; protocol: 'tcp' | 'udp' | 'sctp'; hostIP?: string; containerId: string; }

export interface NetworkSpec {
  id: string;
  name: string;                 // CNI network name
  driver: NetworkDriver;
  bridge?: string;              // bridge: bridge device name
  master?: string;              // macvlan / ipvlan / vlan: host interface
  mode?: string;                // macvlan: bridge|private|vepa|passthru ; ipvlan: l2|l3|l3s
  vlanId?: number;              // vlan: 0–4095 ; bridge: vlan 0–4094
  device?: string;              // host-device
  mtu?: number;
  isGateway?: boolean;
  ipMasq?: boolean;
  ipam: IpamType;
  ranges: Range[][];            // host-local range sets (one per family)
  staticAddresses: StaticAddress[];
  routes: Route[];
  dns?: { nameservers: string[]; search: string[] };
  portMap: boolean;             // chain portmap
  firewall?: { backend: 'iptables' | 'firewalld'; ingressPolicy: 'open' | 'same-bridge' | 'isolated' };
  bandwidth?: { ingressRate: number; ingressBurst: number; egressRate: number; egressBurst: number };
  cniVersion: string;
}

export interface Interface { name: string; networkId: string; mac?: string; requestedIP?: string; }

export interface ContainerNode {
  id: string; kind: 'container'; label: string; image?: string;
  interfaces: Interface[];
  ports: number[];               // ports the service listens on inside the container (for the simulator)
  x: number; y: number;
}
export interface NetworkNode { id: string; kind: 'network'; networkId: string; x: number; y: number; }
export interface ExternalNode { id: string; kind: 'external'; label: string; address: string; x: number; y: number; }
export type TopologyNode = ContainerNode | NetworkNode | ExternalNode;

/** A LOGICAL link drawn in the designer: a container attached to a network (through one of its interfaces), or a network routed to another / to an external host. */
export interface Link { id: string; source: string; target: string; kind: 'attachment' | 'route'; ifName?: string; }

export interface FirewallRule {
  id: string;
  direction: 'ingress' | 'egress';
  protocol: Protocol;
  source: string;                // CIDR, address or "any"
  destination: string;
  sourcePort?: string;           // "80", "1000-2000" or empty
  destinationPort?: string;
  action: 'allow' | 'deny';
  priority: number;              // lower first
  enabled: boolean;
  note?: string;
}

export interface Topology {
  schema: 'hashcod.cns/topology';
  version: 1;
  name: string;
  networks: NetworkSpec[];
  nodes: TopologyNode[];
  links: Link[];
  firewall: { defaultAction: 'allow' | 'deny'; rules: FirewallRule[] };
  portMappings: PortMapping[];
  updatedAt: string;
}

export type Severity = 'error' | 'warning' | 'info';
export interface Finding {
  id: string;                    // stable diagnostic id, e.g. CNS-IP-002
  severity: Severity;
  category: 'config' | 'ip' | 'firewall' | 'route' | 'connectivity' | 'runtime' | 'cni';
  component: string;             // what was analysed (network name, container, rule id…)
  message: string;
  evidence?: string;
  cause?: string;
  fix?: string;
  origin: Origin;
}

export const CNI_VERSIONS = ['0.1.0', '0.2.0', '0.3.0', '0.3.1', '0.4.0', '1.0.0', '1.1.0'] as const;

let seq = 0;
export function newId(prefix: string): string { seq = (seq + 1) % 1e6; return `${prefix}-${Date.now().toString(36)}${seq.toString(36)}`; }

export function emptyTopology(name = 'Topología sin título'): Topology {
  return { schema: 'hashcod.cns/topology', version: 1, name, networks: [], nodes: [], links: [], firewall: { defaultAction: 'allow', rules: [] }, portMappings: [], updatedAt: new Date().toISOString() };
}

export function defaultNetwork(driver: NetworkDriver, name: string, subnet: string): NetworkSpec {
  return { id: newId('net'), name, driver, ipam: driver === 'loopback' ? 'none' : 'host-local', ranges: subnet ? [[{ subnet }]] : [], staticAddresses: [], routes: [],
    portMap: false, cniVersion: '1.0.0', ...(driver === 'bridge' ? { bridge: 'cni0', isGateway: true, ipMasq: true } : {}),
    ...(driver === 'macvlan' ? { master: 'eth0', mode: 'bridge' } : {}), ...(driver === 'ipvlan' ? { master: 'eth0', mode: 'l2' } : {}),
    ...(driver === 'vlan' ? { master: 'eth0', vlanId: 100 } : {}), ...(driver === 'ptp' ? { ipMasq: true } : {}), ...(driver === 'host-device' ? { device: 'eth1' } : {}) };
}
