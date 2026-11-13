// Topology ↔ files: building the CNI network list of each network of a design, importing an existing list into a design, and
// reading/writing project files (*.cnsnet.json) with explicit schema migrations. Export only happens for networks that validate.
import { CNI_VERSIONS, defaultNetwork, emptyTopology, newId, type NetworkDriver, type NetworkSpec, type Topology } from '../shared/models';
import { validateCniText } from './networkValidator';

export const PROJECT_EXT = '.cnsnet.json';

export function buildConfList(n: NetworkSpec): Record<string, unknown> {
  const main: Record<string, unknown> = { type: n.driver };
  if (n.driver === 'bridge') Object.assign(main, { bridge: n.bridge || 'cni0', isGateway: !!n.isGateway, ipMasq: !!n.ipMasq }, n.vlanId ? { vlan: n.vlanId } : {});
  if (n.driver === 'macvlan' || n.driver === 'ipvlan') Object.assign(main, n.master ? { master: n.master } : {}, n.mode ? { mode: n.mode } : {});
  if (n.driver === 'vlan') Object.assign(main, { master: n.master, vlanId: n.vlanId });
  if (n.driver === 'ptp') Object.assign(main, { ipMasq: !!n.ipMasq });
  if (n.driver === 'host-device') Object.assign(main, { device: n.device });
  if (n.mtu) main.mtu = n.mtu;
  if (n.ipam === 'host-local') {
    const ipam: Record<string, unknown> = { type: 'host-local', ranges: n.ranges.map(set => set.map(r => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined && v !== '')))) };
    if (n.routes.length) ipam.routes = n.routes.map(r => (r.gw ? { dst: r.dst, gw: r.gw } : { dst: r.dst }));
    main.ipam = ipam;
  } else if (n.ipam === 'static') {
    main.ipam = { type: 'static', addresses: n.staticAddresses.map(a => (a.gateway ? { address: a.address, gateway: a.gateway } : { address: a.address })), ...(n.routes.length ? { routes: n.routes } : {}) };
  } else if (n.ipam === 'dhcp') main.ipam = { type: 'dhcp' };
  if (n.dns && (n.dns.nameservers.length || n.dns.search.length)) main.dns = { ...(n.dns.nameservers.length ? { nameservers: n.dns.nameservers } : {}), ...(n.dns.search.length ? { search: n.dns.search } : {}) };
  const plugins: Record<string, unknown>[] = [main];
  if (n.portMap) plugins.push({ type: 'portmap', capabilities: { portMappings: true } });
  if (n.firewall) plugins.push({ type: 'firewall', backend: n.firewall.backend, ...(n.firewall.ingressPolicy !== 'open' ? { ingressPolicy: n.firewall.ingressPolicy } : {}) });
  if (n.bandwidth && (n.bandwidth.ingressRate || n.bandwidth.egressRate)) plugins.push({ type: 'bandwidth', ...Object.fromEntries(Object.entries(n.bandwidth).filter(([, v]) => v)) });
  return { cniVersion: n.cniVersion, name: n.name, plugins };
}

/** Exports a network only if its list validates (errors block the export; warnings travel with it). */
export function exportNetwork(n: NetworkSpec): { ok: true; text: string; warnings: string[] } | { ok: false; errors: string[] } {
  const text = JSON.stringify(buildConfList(n), null, 2);
  const v = validateCniText(text);
  if (!v.ok) return { ok: false, errors: v.issues.filter(i => i.severity === 'error').map(i => `${i.path}: ${i.message}`) };
  return { ok: true, text: text + '\n', warnings: v.issues.map(i => `${i.path}: ${i.message}`) };
}

const DRIVERS: NetworkDriver[] = ['bridge', 'macvlan', 'ipvlan', 'ptp', 'vlan', 'host-device', 'dummy', 'loopback'];

/** Imports a CNI list (or single conf) as a network of the design. Only fields the studio models are kept; the rest is reported. */
export function importConfList(text: string): { ok: true; network: NetworkSpec; dropped: string[] } | { ok: false; errors: string[] } {
  const v = validateCniText(text);
  if (!v.ok) return { ok: false, errors: v.issues.filter(i => i.severity === 'error').map(i => `${i.path}: ${i.message}`) };
  const o = v.parsed as Record<string, unknown>;
  const plugins = (v.list ? o.plugins : [o]) as Record<string, unknown>[];
  const main = plugins[0];
  if (!DRIVERS.includes(main.type as NetworkDriver)) return { ok: false, errors: [`El primer plugin («${main.type}») no es un tipo de red que el diseñador modele.`] };
  const n = defaultNetwork(main.type as NetworkDriver, String(o.name), '');
  n.cniVersion = String(o.cniVersion);
  const dropped: string[] = [];
  const known = new Set(['type', 'name', 'cniVersion', 'ipam', 'dns', 'bridge', 'isGateway', 'ipMasq', 'master', 'mode', 'vlanId', 'vlan', 'device', 'mtu']);
  for (const k of Object.keys(main)) if (!known.has(k)) dropped.push(`${main.type}.${k}`);
  Object.assign(n, { bridge: main.bridge ?? n.bridge, isGateway: main.isGateway ?? n.isGateway, ipMasq: main.ipMasq ?? n.ipMasq, master: main.master ?? n.master, mode: main.mode ?? n.mode,
    vlanId: main.vlanId ?? main.vlan ?? n.vlanId, device: main.device ?? n.device, mtu: main.mtu });
  const ipam = main.ipam as Record<string, unknown> | undefined;
  n.ipam = !ipam ? 'none' : (['host-local', 'static', 'dhcp'].includes(String(ipam.type)) ? ipam.type as NetworkSpec['ipam'] : 'none');
  if (ipam && n.ipam === 'none') dropped.push(`ipam.${ipam.type}`);
  if (n.ipam === 'host-local') {
    const sets = (Array.isArray(ipam!.ranges) ? ipam!.ranges : []) as NetworkSpec['ranges'];
    if (typeof ipam!.subnet === 'string') sets.unshift([{ subnet: ipam!.subnet as string, rangeStart: ipam!.rangeStart as string, rangeEnd: ipam!.rangeEnd as string, gateway: ipam!.gateway as string }]);
    n.ranges = sets;
  }
  if (n.ipam === 'static') n.staticAddresses = (ipam!.addresses as NetworkSpec['staticAddresses']) ?? [];
  if (ipam && Array.isArray(ipam.routes)) n.routes = ipam.routes as NetworkSpec['routes'];
  const dns = main.dns as { nameservers?: string[]; search?: string[] } | undefined;
  if (dns) n.dns = { nameservers: dns.nameservers ?? [], search: dns.search ?? [] };
  for (const p of plugins.slice(1)) {
    if (p.type === 'portmap') n.portMap = true;
    else if (p.type === 'firewall') n.firewall = { backend: p.backend === 'firewalld' ? 'firewalld' : 'iptables', ingressPolicy: (['same-bridge', 'isolated'].includes(String(p.ingressPolicy)) ? p.ingressPolicy : 'open') as 'open' };
    else if (p.type === 'bandwidth') n.bandwidth = { ingressRate: Number(p.ingressRate ?? 0), ingressBurst: Number(p.ingressBurst ?? 0), egressRate: Number(p.egressRate ?? 0), egressBurst: Number(p.egressBurst ?? 0) };
    else dropped.push(String(p.type));
  }
  return { ok: true, network: n, dropped };
}

// ---- project files
export function serialize(t: Topology): string { return JSON.stringify({ ...t, updatedAt: new Date().toISOString() }, null, 2) + '\n'; }

/** Reads a project file, migrating older schemas explicitly; anything unknown is refused instead of guessed. */
export function deserialize(text: string): { ok: true; topology: Topology; migrated: boolean } | { ok: false; error: string } {
  let o: Record<string, unknown>;
  try { o = JSON.parse(text); } catch (e) { return { ok: false, error: `El proyecto no es JSON válido: ${(e as Error).message}` }; }
  if (!o || o.schema !== 'hashcod.cns/topology') return { ok: false, error: 'No es un proyecto de Container Network Studio (falta "schema": "hashcod.cns/topology").' };
  let migrated = false;
  if (o.version === 0) {   // v0 (pre-release drafts): links had no kind, firewall was a bare rule list
    o.links = ((o.links as Record<string, unknown>[]) ?? []).map(l => ({ kind: 'attachment', ...l }));
    if (Array.isArray(o.firewall)) o.firewall = { defaultAction: 'allow', rules: o.firewall };
    o.version = 1; migrated = true;
  }
  if (o.version !== 1) return { ok: false, error: `Versión de proyecto ${o.version} no soportada por esta versión de la herramienta.` };
  const t = { ...emptyTopology(), ...o } as Topology;
  if (!Array.isArray(t.networks) || !Array.isArray(t.nodes) || !Array.isArray(t.links)) return { ok: false, error: 'El proyecto está incompleto (networks, nodes y links deben ser listas).' };
  for (const n of t.networks) if (!(CNI_VERSIONS as readonly string[]).includes(n.cniVersion)) return { ok: false, error: `La red ${n.name} usa cniVersion ${n.cniVersion}, que no existe.` };
  t.portMappings = t.portMappings ?? [];
  return { ok: true, topology: t, migrated };
}

/** Attaches a container to a network (one interface + one logical link); returns the interface name. */
export function attach(t: Topology, containerId: string, networkNodeId: string): string | null {
  const c = t.nodes.find(n => n.id === containerId), nn = t.nodes.find(n => n.id === networkNodeId);
  if (!c || c.kind !== 'container' || !nn || nn.kind !== 'network') return null;
  if (c.interfaces.some(i => i.networkId === nn.networkId)) return null;
  const name = `eth${c.interfaces.length}`;
  c.interfaces.push({ name, networkId: nn.networkId });
  t.links.push({ id: newId('link'), source: c.id, target: nn.id, kind: 'attachment', ifName: name });
  return name;
}

export function detach(t: Topology, linkId: string): void {
  const l = t.links.find(x => x.id === linkId);
  if (!l) return;
  t.links = t.links.filter(x => x.id !== linkId);
  const c = t.nodes.find(n => n.id === l.source), nn = t.nodes.find(n => n.id === l.target);
  if (l.kind === 'attachment' && c?.kind === 'container' && nn?.kind === 'network') c.interfaces = c.interfaces.filter(i => i.networkId !== nn.networkId);
}

export function removeNode(t: Topology, id: string): void {
  const node = t.nodes.find(n => n.id === id);
  for (const l of t.links.filter(l => l.source === id || l.target === id)) detach(t, l.id);
  t.nodes = t.nodes.filter(n => n.id !== id);
  if (node?.kind === 'network') {
    t.networks = t.networks.filter(n => n.id !== node.networkId);
    for (const c of t.nodes) if (c.kind === 'container') c.interfaces = c.interfaces.filter(i => i.networkId !== node.networkId);
  }
  if (node?.kind === 'container') t.portMappings = t.portMappings.filter(p => p.containerId !== id);
}
