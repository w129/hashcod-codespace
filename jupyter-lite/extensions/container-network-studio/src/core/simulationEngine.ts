// The network simulator: a LOGICAL model of what a CNI setup would do, evaluated in the browser. Addresses come from the real
// host-local allocator (Go → WebAssembly, passed in as `Allocator`), static ones from the design; DHCP cannot be simulated (it
// depends on a server) and is reported as unknown. Reachability is decided by the model's rules below, never by sending packets,
// and every result carries origin 'simulation'. A model without conflicts does NOT prove the network is secure or that the kernel
// would behave the same: see docs (differences with the real kernel/runtime).
import type { ContainerNode, Finding, NetworkSpec, Topology } from '../shared/models';
import { cidrContains, parseCIDR, parseIP } from './ip';
import { evaluate, type Flow } from './firewall';

export interface Allocator {
  allocate(req: { plugin: unknown; name: string; cniVersion: string; state: unknown; requests: { id: string; ifname: string; ip?: string }[] }): Promise<{ assigned: { id: string; ifname: string; addresses: string[]; gateways: string[]; error?: string }[]; state: unknown } | { error: string }>;
}

export interface Lease { container: string; containerId: string; ifName: string; network: string; networkId: string; addresses: string[]; gateways: string[]; source: 'host-local' | 'static' | 'dhcp' | 'none'; error?: string; origin: 'simulation'; }
export interface Simulation { leases: Lease[]; findings: Finding[]; at: string; states: Record<string, unknown>; }

export async function simulateAddresses(t: Topology, alloc: Allocator, previous: Record<string, unknown> = {}): Promise<Simulation> {
  const leases: Lease[] = [], findings: Finding[] = [], states: Record<string, unknown> = {};
  const containers = t.nodes.filter((n): n is ContainerNode => n.kind === 'container');
  for (const net of t.networks) {
    const members = containers.flatMap(c => c.interfaces.filter(i => i.networkId === net.id).map(i => ({ c, i })));
    if (!members.length) continue;
    const base = { network: net.name, networkId: net.id, origin: 'simulation' as const };
    if (net.ipam === 'host-local') {
      const r = await alloc.allocate({ plugin: { type: net.driver, ipam: { type: 'host-local', ranges: net.ranges } }, name: net.name, cniVersion: net.cniVersion, state: previous[net.id] ?? { reservations: [], last: {} },
        requests: members.map(({ c, i }) => ({ id: c.id, ifname: i.name, ...(i.requestedIP ? { ip: i.requestedIP } : {}) })) });
      if ('error' in r) { findings.push({ id: 'CNS-IPAM-001', severity: 'error', category: 'ip', component: net.name, message: `host-local rechazó la configuración: ${r.error}`, origin: 'simulation' }); continue; }
      states[net.id] = r.state;
      r.assigned.forEach((a, k) => {
        const { c, i } = members[k];
        leases.push({ ...base, container: c.label, containerId: c.id, ifName: i.name, addresses: a.addresses, gateways: a.gateways, source: 'host-local', error: a.error });
        if (a.error) findings.push({ id: /no IP addresses available/.test(a.error) ? 'CNS-IPAM-002' : 'CNS-IPAM-003', severity: 'error', category: 'ip', component: `${c.label}/${i.name}`, message: a.error,
          cause: /no IP addresses available/.test(a.error) ? `La subred de ${net.name} no tiene más direcciones libres.` : 'host-local no pudo dar la dirección pedida.', fix: 'Amplía el rango o libera reservas.', origin: 'simulation' });
      });
    } else if (net.ipam === 'static') {
      members.forEach(({ c, i }, k) => {
        const s = net.staticAddresses[k];
        leases.push({ ...base, container: c.label, containerId: c.id, ifName: i.name, addresses: s ? [s.address] : [], gateways: s?.gateway ? [s.gateway] : [], source: 'static', error: s ? undefined : 'sin dirección estática para esta interfaz' });
        if (!s) findings.push({ id: 'CNS-IP-008', severity: 'error', category: 'ip', component: `${c.label}/${i.name}`, message: `La red ${net.name} usa IPAM estático y no tiene dirección para esta interfaz.`, fix: 'Añade una dirección estática por interfaz.', origin: 'simulation' });
      });
      const seen = new Set<string>();
      for (const s of net.staticAddresses) { const ip = s.address.split('/')[0]; if (seen.has(ip)) findings.push({ id: 'CNS-IP-006', severity: 'error', category: 'ip', component: net.name, message: `Dirección estática duplicada: ${ip}.`, origin: 'simulation' }); seen.add(ip); }
    } else {
      members.forEach(({ c, i }) => leases.push({ ...base, container: c.label, containerId: c.id, ifName: i.name, addresses: [], gateways: [], source: net.ipam === 'dhcp' ? 'dhcp' : 'none',
        error: net.ipam === 'dhcp' ? 'DHCP depende de un servidor real: no se simula' : 'sin IPAM: la interfaz no tendría IP' }));
    }
  }
  const all = new Map<string, string>();
  for (const l of leases) for (const a of l.addresses) { const ip = a.split('/')[0]; if (all.has(ip)) findings.push({ id: 'CNS-IP-006', severity: 'error', category: 'ip', component: `${l.container}/${l.ifName}`, message: `${ip} también está asignada a ${all.get(ip)}.`, origin: 'simulation' }); all.set(ip, `${l.container}/${l.ifName}`); }
  return { leases, findings, at: new Date().toISOString(), states };
}

// ---- reachability
export type Verdict = 'reachable' | 'blocked' | 'unknown';
export interface Hop { component: string; result: 'ok' | 'fail' | 'unknown'; evidence: string; }
export interface Trace { from: string; to: string; protocol: Flow['protocol']; port?: number; verdict: Verdict; hops: Hop[]; cause?: string; fix?: string; origin: 'simulation'; }

function l2Between(net: NetworkSpec): { result: Hop['result']; evidence: string } {
  switch (net.driver) {
    case 'bridge': return net.firewall?.ingressPolicy === 'isolated' ? { result: 'fail', evidence: `firewall ingressPolicy=isolated en ${net.name}` } : { result: 'ok', evidence: `mismo puente ${net.bridge || 'cni0'}` };
    case 'macvlan': return net.mode === 'private' ? { result: 'fail', evidence: 'macvlan en modo private: los hermanos no se ven' } : net.mode === 'vepa' ? { result: 'unknown', evidence: 'macvlan vepa: depende del switch externo (hairpin)' } : net.mode === 'passthru' ? { result: 'unknown', evidence: 'macvlan passthru: una sola interfaz por master' } : { result: 'ok', evidence: 'macvlan bridge sobre el mismo master' };
    case 'ipvlan': return { result: 'ok', evidence: `ipvlan ${net.mode || 'l2'} sobre ${net.master || 'master'}` };
    case 'ptp': return { result: 'ok', evidence: 'ptp: rutas por host en el espacio de red del host (no hay L2 compartido)' };
    case 'vlan': return { result: 'ok', evidence: `misma VLAN ${net.vlanId} en ${net.master}` };
    default: return { result: 'unknown', evidence: `${net.driver}: el modelo no decide la conectividad entre contenedores` };
  }
}

function addrOf(sim: Simulation, containerId: string, netId?: string): Lease | undefined { return sim.leases.find(l => l.containerId === containerId && (!netId || l.networkId === netId) && l.addresses.length); }

export function trace(t: Topology, sim: Simulation, fromId: string, toId: string, protocol: Flow['protocol'], port?: number): Trace {
  const node = (id: string) => t.nodes.find(n => n.id === id);
  const from = node(fromId), to = node(toId);
  const label = (n: typeof from) => !n ? '?' : n.kind === 'container' ? n.label : n.kind === 'external' ? n.label : t.networks.find(x => x.id === n.networkId)?.name ?? '?';
  const res: Trace = { from: label(from), to: label(to), protocol, port, verdict: 'reachable', hops: [], origin: 'simulation' };   // lowered to unknown/blocked by the hops
  const fail = (component: string, evidence: string, cause: string, fix: string): Trace => ({ ...res, verdict: 'blocked', hops: [...res.hops, { component, result: 'fail', evidence }], cause, fix });
  if (!from || from.kind !== 'container') return fail(label(from), 'el origen no es un contenedor', 'El simulador traza desde contenedores.', 'Elige un contenedor como origen.');
  const src = sim.leases.filter(l => l.containerId === from.id && l.addresses.length);
  if (!src.length) return fail(from.label, 'sin dirección IP simulada', 'El contenedor no recibió dirección (sin IPAM, DHCP no simulable o rango agotado).', 'Revisa el IPAM de sus redes.');
  res.hops.push({ component: from.label, result: 'ok', evidence: src.map(l => `${l.ifName} ${l.addresses.join(', ')}`).join(' · ') });
  let dstAddr = '';
  let via = src[0];   // the interface the traffic leaves from (the one on the shared network when there is one)
  if (to?.kind === 'container') {
    const shared = src.find(l => addrOf(sim, to.id, l.networkId));
    const dl = shared ? addrOf(sim, to.id, shared.networkId)! : addrOf(sim, to.id);
    if (!dl) return fail(to.label, 'sin dirección IP simulada', 'El destino no tiene dirección.', 'Revisa el IPAM de sus redes.');
    dstAddr = dl.addresses[0].split('/')[0];
    if (shared) {
      via = shared;
      const net = t.networks.find(n => n.id === shared.networkId)!;
      const l2 = l2Between(net);
      res.hops.push({ component: `red ${net.name}`, ...l2 });
      if (l2.result === 'fail') return { ...res, verdict: 'blocked', cause: l2.evidence, fix: 'Cambia el modo o la política de la red, o conecta los contenedores a otra red común.' };
      if (l2.result === 'unknown') res.verdict = 'unknown';
    } else {
      const routed = t.links.some(l => l.kind === 'route' && [src[0].networkId, dl.networkId].every(id => [l.source, l.target].some(nid => (node(nid) as { networkId?: string })?.networkId === id)));
      const gw = src.some(l => l.gateways.length);
      if (!routed) return fail(`${src[0].network} → ${dl.network}`, 'no comparten red y no hay una ruta entre sus redes en el diseño', 'Están en redes distintas sin ruta modelada.', 'Conecta ambos a una red común o dibuja una ruta entre las redes.');
      res.hops.push({ component: `${src[0].network} → ${dl.network}`, result: gw ? 'ok' : 'unknown', evidence: gw ? `ruta modelada vía gateway ${src.find(l => l.gateways.length)!.gateways[0]}` : 'ruta modelada pero el origen no tiene gateway' });
      if (!gw) res.verdict = 'unknown';
    }
    if (port !== undefined && protocol !== 'icmp' && !to.ports.includes(port)) return fail(to.label, `no declara servicio en ${port}/${protocol}`, 'Nada escucha en ese puerto según el diseño.', 'Añade el puerto a los servicios del contenedor o corrige el puerto.');
  } else if (to?.kind === 'external') {
    const a = parseIP(to.address);
    if (!a) return fail(to.label, `dirección externa no válida: ${to.address}`, 'Dirección mal escrita.', 'Corrige la dirección del nodo externo.');
    dstAddr = a.text;
    const egress = src.map(l => t.networks.find(n => n.id === l.networkId)!).find(n => (n.driver === 'bridge' && n.isGateway && n.ipMasq) || (n.driver === 'ptp' && n.ipMasq));
    const physical = src.map(l => t.networks.find(n => n.id === l.networkId)!).find(n => ['macvlan', 'ipvlan', 'vlan', 'host-device'].includes(n.driver));
    if (egress) res.hops.push({ component: `salida por ${egress.name}`, result: 'ok', evidence: 'gateway en el host + ipMasq (NAT de salida)' });
    else if (physical) { res.hops.push({ component: `salida por ${physical.name}`, result: 'unknown', evidence: `${physical.driver} sale directamente a la red física de ${physical.master || physical.device}: depende de esa red` }); res.verdict = 'unknown'; }
    else return fail('salida', 'ninguna red del contenedor tiene gateway con ipMasq ni sale a una red física', 'Sin ruta de salida en el modelo.', 'Activa isGateway e ipMasq en un bridge, o ipMasq en ptp.');
  } else return fail(label(to), 'destino no admitido', 'El destino debe ser un contenedor o un nodo externo.', 'Elige otro destino.');
  const fw = evaluate(t.firewall.rules, t.firewall.defaultAction, { direction: to?.kind === 'external' ? 'egress' : 'ingress', protocol, source: via.addresses[0].split('/')[0], destination: dstAddr, destinationPort: port });
  res.hops.push({ component: 'política de firewall (simulada)', result: fw.action === 'allow' ? 'ok' : 'fail', evidence: fw.reason });
  if (fw.action === 'deny') return { ...res, verdict: 'blocked', cause: `La política lo deniega: ${fw.reason}.`, fix: 'Ajusta la regla en Firewall Rules Studio.' };
  return res;
}

/** Published ports: who answers a request to hostIP:hostPort from outside, according to the model. */
export function tracePortMapping(t: Topology, sim: Simulation, hostPort: number, protocol: 'tcp' | 'udp' | 'sctp'): Trace {
  const m = t.portMappings.find(p => p.hostPort === hostPort && p.protocol === protocol);
  const base: Trace = { from: 'exterior', to: `host:${hostPort}/${protocol}`, protocol, port: hostPort, verdict: 'blocked', hops: [], origin: 'simulation' };
  if (!m) return { ...base, hops: [{ component: 'portmap', result: 'fail', evidence: 'ningún contenedor publica ese puerto' }], cause: 'Puerto no publicado.', fix: 'Añade una publicación de puerto.' };
  const c = t.nodes.find(n => n.id === m.containerId) as ContainerNode | undefined;
  const lease = c && sim.leases.find(l => l.containerId === c.id && l.addresses.length && t.networks.find(n => n.id === l.networkId)?.portMap);
  if (!c || !lease) return { ...base, hops: [{ component: 'portmap', result: 'fail', evidence: 'el contenedor no tiene dirección en una red con portmap' }], cause: 'portmap no está encadenado en su red o no tiene IP.', fix: 'Activa portmap en la red y revisa su IPAM.' };
  base.hops.push({ component: 'portmap (DNAT simulado)', result: 'ok', evidence: `${m.hostIP || '0.0.0.0'}:${hostPort} → ${lease.addresses[0].split('/')[0]}:${m.containerPort}` });
  if (!c.ports.includes(m.containerPort)) return { ...base, hops: [...base.hops, { component: c.label, result: 'fail', evidence: `no declara servicio en ${m.containerPort}/${protocol}` }], cause: 'Nada escucha en el puerto de destino.', fix: 'Corrige containerPort o el puerto del servicio.' };
  const fw = evaluate(t.firewall.rules, t.firewall.defaultAction, { direction: 'ingress', protocol, source: '0.0.0.0', destination: lease.addresses[0].split('/')[0], destinationPort: m.containerPort });
  base.hops.push({ component: 'política de firewall (simulada)', result: fw.action === 'allow' ? 'ok' : 'fail', evidence: fw.reason });
  return fw.action === 'allow' ? { ...base, verdict: 'reachable' } : { ...base, cause: fw.reason, fix: 'Ajusta la política.' };
}

export function inSubnet(addr: string, subnet: string): boolean { const a = parseIP(addr), c = parseCIDR(subnet); return !!a && !!c && cidrContains(c, a); }
