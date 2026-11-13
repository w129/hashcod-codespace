// IP Address Manager: plans IPv4/IPv6 subnets (calculator, splitting, free-block suggestion), edits host-local ranges and gateways,
// static addresses and per-interface requests, and shows the address table. Addresses marked "simulada" come from the real
// host-local allocator running in the browser over an in-memory store: they are NOT reservations on any system.
import { ToolPanel, simNotice } from '../../ui/panel';
import { badge, button, clear, download, field, h, input, section, select, table } from '../../ui/dom';
import type { Studio } from '../../shared/workspace';
import type { NetworkSpec } from '../../shared/models';
import { icons } from '../../launcher/registerIcons';
import { cidrContains, cidrOverlaps, countText, formatIP, parseCIDR, parseIP, splitCIDR, usableRange, type Cidr } from '../../core/ip';
import { validateTopology } from '../../core/networkValidator';
import { buildConfList } from '../../core/topologyManager';
import { notify } from '../../shared/notifications';
import { safeName } from '../../integrations/jupyterlab';
import { libcniValidate } from '../../integrations/cni';

export function describeCidr(text: string): { ok: true; rows: [string, string][]; c: Cidr } | { ok: false; error: string } {
  const c = parseCIDR(text);
  if (!c) return { ok: false, error: 'Escribe una red en notación CIDR: 10.0.0.0/24 o fd00::/64.' };
  const u = usableRange(c);
  const rows: [string, string][] = [['Familia', c.family === 4 ? 'IPv4' : 'IPv6'], ['Red', c.text], ['Prefijo', `/${c.prefix}`], ['Direcciones del bloque', countText(c.size)],
    ['Primera utilizable (host-local)', u ? formatIP(u.first, c.family) : '—'], ['Última utilizable', u ? formatIP(u.last, c.family) : '—'], ['Utilizables', u ? countText(u.count) : '0 (demasiado pequeña para host-local)']];
  if (c.family === 4) rows.push(['Broadcast', formatIP(c.last, 4)]);
  if (c.hostBitsSet) rows.push(['Aviso', `La entrada tenía bits de host; la red es ${c.text}.`]);
  return { ok: true, rows, c };
}

/** First block of `prefix` inside `pool` that overlaps none of `used`. */
export function suggestFree(pool: string, prefix: number, used: string[]): string | null {
  const p = parseCIDR(pool); if (!p || prefix < p.prefix) return null;
  const taken = used.map(parseCIDR).filter((x): x is Cidr => !!x);
  for (const b of splitCIDR(p, prefix, 65536)) if (!taken.some(u => cidrOverlaps(u, b))) return b.text;
  return null;
}

export class IpManagerPanel extends ToolPanel {
  private calc = '10.88.0.0/16';
  private split = '24';
  private suggestPrefix = '24';
  private family: '4' | '6' = '4';
  constructor(studio: Studio) { super(studio, 'cns-ip-manager', 'IP Address Manager', 'Subredes IPv4/IPv6, rangos, gateways, reservas y asignaciones IPAM', icons.ipManager); }

  render(): void {
    const t = this.studio.topology;
    const calcBox = h('div', { class: 'cns-calc' });
    const drawCalc = () => {
      const d = describeCidr(this.calc);
      const pre = Number(this.split);
      clear(calcBox, d.ok ? table(['Dato', 'Valor'], d.rows.map(([k, v]) => [k, h('code', null, v)]), { 'data-testid': 'cns-ip-calc' }) : h('p', { class: 'cns-error', role: 'alert' }, d.error),
        d.ok && pre > d.c.prefix && pre <= (d.c.family === 4 ? 32 : 128) ? h('details', { class: 'cns-details' }, h('summary', null, `Dividir en /${pre} (${countText(1n << BigInt(pre - d.c.prefix))} bloques; se muestran hasta 64)`),
          h('ol', { class: 'cns-split' }, ...splitCIDR(d.c, pre, 64).map(b => h('li', null, h('code', null, b.text))))) : null);
    };
    drawCalc();
    const used = t.networks.flatMap(n => n.ranges.flat().map(r => r.subnet));
    const sugg = h('p', { class: 'cns-muted', 'data-testid': 'cns-ip-suggest' });
    const suggest = () => { const s = suggestFree(this.family === '4' ? '10.0.0.0/8' : 'fd00::/8', Number(this.suggestPrefix), used); sugg.textContent = s ? `Bloque libre: ${s}` : 'No hay bloque libre de ese tamaño en el rango privado.'; };

    const nets = t.networks.filter(n => n.driver !== 'loopback');
    const netCards = nets.map(n => this.networkCard(n));
    const findings = validateTopology(t).filter(f => f.category === 'ip');
    const sim = this.studio.simulation;
    const rows: (Node | string)[][] = [];
    for (const n of nets) {
      const members = t.nodes.filter(x => x.kind === 'container').flatMap(c => c.kind === 'container' ? c.interfaces.filter(i => i.networkId === n.id).map(i => ({ c, i })) : []);
      for (const { c, i } of members) {
        const lease = sim?.leases.find(l => l.containerId === c.id && l.networkId === n.id);
        const subnet = n.ipam === 'host-local' ? n.ranges.flat().map(r => r.subnet).join(', ') : n.ipam === 'static' ? 'estática' : n.ipam;
        const addr = lease?.addresses.join(', ') || i.requestedIP || '—';
        const state = lease?.error ? badge(lease.error, 'error') : lease?.addresses.length ? badge('simulada (no reservada en el sistema)', 'sim') : i.requestedIP ? badge('pedida (asignación estática)', 'info') : n.ipam === 'dhcp' ? badge('DHCP: depende de un servidor real', 'muted') : badge('sin asignar: pulsa «Asignar (simular)»', 'muted');
        rows.push([subnet, h('code', null, addr), lease?.gateways.join(', ') || n.ranges.flat().map(r => r.gateway).filter(Boolean).join(', ') || '—', n.ipam, state, `${c.label}/${i.name}`]);
      }
    }
    clear(this.body,
      simNotice('Las asignaciones de esta tabla las calcula el asignador real de host-local en tu navegador, sobre reservas simuladas. No reservan direcciones en ningún sistema.'),
      h('div', { class: 'cns-grid2' },
        section('Calculadora de subredes', field('Red (CIDR)', input(this.calc, v => { this.calc = v; drawCalc(); }, { 'aria-label': 'Red CIDR', 'data-testid': 'cns-ip-calc-input' })),
          field('Dividir en prefijo', input(this.split, v => { this.split = v; drawCalc(); }, { inputMode: 'numeric', 'aria-label': 'Prefijo para dividir' })), calcBox),
        section('Sugerir una subred libre', h('div', { class: 'cns-row' }, select([['4', 'IPv4 (10.0.0.0/8)'], ['6', 'IPv6 (fd00::/8)']], this.family, v => { this.family = v as '4'; suggest(); }),
          input(this.suggestPrefix, v => { this.suggestPrefix = v; suggest(); }, { inputMode: 'numeric', 'aria-label': 'Prefijo', style: 'width:5em' }), button('Sugerir', suggest)), sugg,
          h('p', { class: 'cns-muted' }, `Evita las ${used.length} subredes que ya usa el diseño.`))),
      nets.length ? h('div', { class: 'cns-stack' }, ...netCards) : h('div', { class: 'cns-empty' }, 'Crea una red en el Network Designer para planificar sus direcciones.'),
      section('Direcciones', h('div', { class: 'cns-row' }, button('Asignar (simular con host-local)', () => void this.studio.simulate().then(() => notify.ok('Asignación simulada lista.'), e => notify.error((e as Error).message)), 'primary', { 'data-testid': 'cns-ip-simulate' }),
        sim ? badge(`simulación ${new Date(sim.at).toLocaleTimeString()}`, 'sim') : badge('sin simular', 'muted')),
        rows.length ? table(['Subred', 'Dirección IP', 'Gateway', 'Tipo de asignación', 'Estado de reserva', 'Contenedor asociado'], rows, { 'data-testid': 'cns-ip-table' }) : h('p', { class: 'cns-muted' }, 'Ningún contenedor está conectado a una red todavía.')),
      section('Validación de direcciones', h('ul', { class: 'cns-issues', 'data-testid': 'cns-ip-findings' }, ...(findings.length ? findings.map(f => h('li', { class: `is-${f.severity}` }, h('code', null, f.id), ` ${f.component}: ${f.message}`)) : [h('li', { class: 'is-ok' }, 'Sin conflictos de direcciones.')]))));
    suggest();
  }

  private networkCard(n: NetworkSpec): HTMLElement {
    const upd = (fn: (x: NetworkSpec) => void) => this.studio.update('ip', t => { const x = t.networks.find(y => y.id === n.id); if (x) fn(x); });
    const body: (Node | null)[] = [h('p', { class: 'cns-muted' }, `${n.driver} · IPAM ${n.ipam} · CNI ${n.cniVersion}`)];
    if (n.ipam === 'host-local') {
      n.ranges.forEach((set, si) => set.forEach((r, ri) => {
        const c = parseCIDR(r.subnet);
        const err = (k: 'subnet' | 'rangeStart' | 'rangeEnd' | 'gateway') => {
          const v = r[k]; if (!v) return undefined;
          if (k === 'subnet') return c ? undefined : 'CIDR no válido';
          const a = parseIP(v); if (!a) return 'IP no válida';
          return c && !cidrContains(c, a) ? (k === 'gateway' ? 'fuera de la subred (host-local lo acepta, pero no sería alcanzable)' : 'fuera de la subred') : undefined;
        };
        const setR = (k: 'subnet' | 'rangeStart' | 'rangeEnd' | 'gateway') => (v: string) => upd(x => { x.ranges[si][ri][k] = v.trim() || undefined as unknown as string; });
        body.push(h('fieldset', { class: 'cns-fieldset' }, h('legend', null, `Conjunto ${si + 1}${set.length > 1 ? ` · rango ${ri + 1}` : ''}${c ? ` · IPv${c.family}` : ''}`),
          h('div', { class: 'cns-grid4' }, field('Subred', input(r.subnet, setR('subnet'), { 'aria-label': `Subred de ${n.name}` }), err('subnet')), field('Inicio', input(r.rangeStart ?? '', setR('rangeStart'), { placeholder: 'automático' }), err('rangeStart')),
            field('Fin', input(r.rangeEnd ?? '', setR('rangeEnd'), { placeholder: 'automático' }), err('rangeEnd')), field('Gateway', input(r.gateway ?? '', setR('gateway'), { placeholder: c ? formatIP(c.network + 1n, c.family) : '' }), err('gateway'))),
          button('Quitar', () => upd(x => { x.ranges[si].splice(ri, 1); if (!x.ranges[si].length) x.ranges.splice(si, 1); }), 'ghost')));
      }));
      body.push(h('div', { class: 'cns-row' }, button('Añadir subred IPv4', () => upd(x => { x.ranges.push([{ subnet: suggestFree('10.0.0.0/8', 24, this.studio.topology.networks.flatMap(y => y.ranges.flat().map(z => z.subnet))) ?? '10.99.0.0/24' }]); })),
        button('Añadir subred IPv6 (doble pila)', () => upd(x => { x.ranges.push([{ subnet: suggestFree('fd00::/8', 64, this.studio.topology.networks.flatMap(y => y.ranges.flat().map(z => z.subnet))) ?? 'fd00:99::/64' }]); }))));
    } else if (n.ipam === 'static') {
      n.staticAddresses.forEach((a, i) => body.push(h('div', { class: 'cns-grid4' }, field('Dirección (CIDR)', input(a.address, v => upd(x => { x.staticAddresses[i].address = v.trim(); })), parseCIDR(a.address) ? undefined : 'Usa CIDR, p. ej. 10.0.0.5/24'),
        field('Gateway', input(a.gateway ?? '', v => upd(x => { x.staticAddresses[i].gateway = v.trim() || undefined; }))), button('Quitar', () => upd(x => { x.staticAddresses.splice(i, 1); }), 'ghost'))));
      body.push(button('Añadir dirección estática', () => upd(x => { x.staticAddresses.push({ address: '10.0.0.10/24' }); })));
    } else body.push(h('p', { class: 'cns-muted' }, n.ipam === 'dhcp' ? 'DHCP: la dirección la daría un servidor DHCP real a través del daemon cni-dhcp; aquí no se simula.' : 'Sin IPAM: las interfaces no tendrían dirección.'));
    body.push(h('div', { class: 'cns-row' },
      button('Validar con libcni', async () => { try { const r = await libcniValidate(JSON.stringify(buildConfList(n))); r.valid ? notify.ok(`${n.name}: libcni y host-local aceptan la configuración.`) : notify.error(`${n.name}: ${r.errors.join(' · ')}`); } catch (e) { notify.error((e as Error).message); } }),
      button('Exportar IPAM', async () => { const ipam = (buildConfList(n).plugins as Record<string, unknown>[])[0].ipam ?? { type: 'none' }; const text = JSON.stringify(ipam, null, 2) + '\n';
        const p = await this.studio.files.write(`${this.studio.settings.current.projectFolder}/ipam/${safeName(n.name)}.ipam.json`, text); notify.ok(`IPAM exportado en ${p}`); }),
      button('Descargar', () => download(`${safeName(n.name)}.ipam.json`, JSON.stringify((buildConfList(n).plugins as Record<string, unknown>[])[0].ipam ?? {}, null, 2) + '\n'), 'ghost')));
    return section(`Red ${n.name}`, ...body);
  }
}
