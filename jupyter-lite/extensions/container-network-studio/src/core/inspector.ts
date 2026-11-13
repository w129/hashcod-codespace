// Container Connectivity Inspector checks (static analysis over the design + the simulation). Each check names the component it
// analysed, its result, the evidence, the probable cause and the recommended action. No packet is sent anywhere.
import type { ContainerNode, Topology } from '../shared/models';
import { isIfName, parseIP } from './ip';
import { evaluate } from './firewall';
import { trace, type Simulation } from './simulationEngine';

export interface Check { component: string; result: 'ok' | 'fail' | 'warn' | 'info'; evidence: string; cause?: string; fix?: string; }

export function inspectPair(t: Topology, sim: Simulation, fromId: string, toId: string, protocol: 'tcp' | 'udp' | 'sctp' | 'icmp', port?: number): Check[] {
  const out: Check[] = [];
  const a = t.nodes.find(n => n.id === fromId) as ContainerNode | undefined, b = t.nodes.find(n => n.id === toId);
  if (!a || a.kind !== 'container' || !b) return [{ component: 'selección', result: 'fail', evidence: 'origen o destino no encontrados', fix: 'Elige un contenedor de origen y un destino.' }];
  // interfaces
  const badIf = a.interfaces.filter(i => !isIfName(i.name) || !t.networks.some(n => n.id === i.networkId));
  out.push(a.interfaces.length && !badIf.length ? { component: `interfaces de ${a.label}`, result: 'ok', evidence: a.interfaces.map(i => `${i.name} → ${t.networks.find(n => n.id === i.networkId)?.name}`).join(', ') }
    : { component: `interfaces de ${a.label}`, result: 'fail', evidence: a.interfaces.length ? `interfaces sin red o con nombre no válido: ${badIf.map(i => i.name).join(', ')}` : 'sin interfaces', cause: 'El contenedor no está conectado a ninguna red válida.', fix: 'Conéctalo a una red en el Network Designer.' });
  // addresses
  const la = sim.leases.filter(l => l.containerId === a.id);
  const okA = la.filter(l => l.addresses.length);
  out.push(okA.length ? { component: `dirección de ${a.label}`, result: 'ok', evidence: okA.map(l => `${l.ifName} ${l.addresses.join(', ')} (simulada)`).join(' · ') }
    : { component: `dirección de ${a.label}`, result: 'fail', evidence: la.map(l => l.error).filter(Boolean).join(' · ') || 'sin dirección', cause: 'Sin IPAM, DHCP no simulable o rango agotado.', fix: 'Revisa el IPAM en el IP Address Manager.' });
  if (b.kind === 'container') {
    const lb = sim.leases.filter(l => l.containerId === b.id && l.addresses.length);
    out.push(lb.length ? { component: `dirección de ${b.label}`, result: 'ok', evidence: lb.map(l => `${l.ifName} ${l.addresses.join(', ')} (simulada)`).join(' · ') } : { component: `dirección de ${b.label}`, result: 'fail', evidence: 'sin dirección', cause: 'El destino no recibió dirección.', fix: 'Revisa el IPAM de sus redes.' });
    const shared = okA.filter(l => lb.some(m => m.networkId === l.networkId));
    out.push(shared.length ? { component: 'subred común', result: 'ok', evidence: shared.map(l => l.network).join(', ') }
      : { component: 'subred común', result: 'warn', evidence: 'no comparten red', cause: 'Para llegar hace falta una ruta entre sus redes.', fix: 'Conéctalos a una red común o dibuja una ruta lógica entre las redes.' });
    if (!shared.length) {
      const gw = okA.find(l => l.gateways.length);
      out.push(gw ? { component: 'gateway del origen', result: 'ok', evidence: `${gw.gateways[0]} en ${gw.network}` } : { component: 'gateway del origen', result: 'fail', evidence: 'ninguna interfaz del origen tiene gateway', cause: 'Sin gateway no hay ruta fuera de la subred.', fix: 'Activa isGateway en el bridge o define un gateway en el rango.' });
    }
    if (port !== undefined && protocol !== 'icmp') out.push(b.ports.includes(port) ? { component: `puerto ${port}/${protocol} en ${b.label}`, result: 'ok', evidence: 'declarado en el diseño' }
      : { component: `puerto ${port}/${protocol} en ${b.label}`, result: 'fail', evidence: `declara: ${b.ports.join(', ') || 'ninguno'}`, cause: 'Ningún servicio escucha en ese puerto según el diseño.', fix: 'Corrige el puerto o añade el servicio al contenedor.' });
  } else if (b.kind === 'external') {
    out.push(parseIP(b.address) ? { component: `dirección de ${b.label}`, result: 'ok', evidence: b.address } : { component: `dirección de ${b.label}`, result: 'fail', evidence: b.address || 'vacía', fix: 'Escribe una IP válida en el nodo externo.' });
  }
  // DNS
  const dnsNets = okA.map(l => t.networks.find(n => n.id === l.networkId)).filter(n => n?.dns?.nameservers.length);
  out.push(dnsNets.length ? { component: 'DNS', result: 'info', evidence: `nameservers: ${dnsNets.flatMap(n => n!.dns!.nameservers).join(', ')}`, cause: 'Configurado en la red; el simulador no resuelve nombres.' }
    : { component: 'DNS', result: 'info', evidence: 'ninguna red del origen configura DNS', cause: 'Sin componente DNS configurado no se comprueba la resolución de nombres.' });
  // firewall
  const dst = b.kind === 'container' ? (sim.leases.find(l => l.containerId === b.id && l.addresses.length && okA.some(m => m.networkId === l.networkId)) ?? sim.leases.find(l => l.containerId === b.id && l.addresses.length))?.addresses[0]?.split('/')[0] : b.kind === 'external' ? b.address : undefined;
  if (okA.length && dst) {
    const d = evaluate(t.firewall.rules, t.firewall.defaultAction, { direction: b.kind === 'external' ? 'egress' : 'ingress', protocol, source: (b.kind === 'container' ? okA.find(l => sim.leases.some(m => m.containerId === b.id && m.networkId === l.networkId)) ?? okA[0] : okA[0]).addresses[0].split('/')[0], destination: dst, destinationPort: port });
    out.push(d.action === 'allow' ? { component: 'política de firewall (simulada)', result: 'ok', evidence: d.reason } : { component: 'política de firewall (simulada)', result: 'fail', evidence: d.reason, cause: 'La política deniega este tráfico.', fix: 'Ajusta la regla en Firewall Rules Studio.' });
  }
  // the full path
  const tr = trace(t, sim, a.id, b.id, protocol, port);
  out.push({ component: 'ruta completa (modelo)', result: tr.verdict === 'reachable' ? 'ok' : tr.verdict === 'blocked' ? 'fail' : 'warn', evidence: tr.hops.map(x => `${x.component}: ${x.evidence}`).join(' → '), cause: tr.cause, fix: tr.fix });
  return out;
}
