// Network Simulator: runs the logical model of the design — address assignment with the real host-local allocator, routes,
// port publications and the access policy — and evaluates traffic tests hop by hop. Scenarios (design + tests + results) are saved
// as files; reports export as Markdown. It never runs or pretends to run a container.
import { ToolPanel, simNotice } from '../../ui/panel';
import { badge, button, clear, download, h, input, section, select, table } from '../../ui/dom';
import type { Studio } from '../../shared/workspace';
import { icons } from '../../launcher/registerIcons';
import { trace, tracePortMapping, type Trace } from '../../core/simulationEngine';
import { deserialize, serialize } from '../../core/topologyManager';
import { containerArt } from '../../ui/art';
import { notify } from '../../shared/notifications';
import { safeName } from '../../integrations/jupyterlab';

interface Test { from: string; to: string; protocol: 'tcp' | 'udp' | 'sctp' | 'icmp'; port?: number; }

export class NetworkSimulatorPanel extends ToolPanel {
  private tests: Test[] = [];
  private results: Trace[] = [];
  constructor(studio: Studio) { super(studio, 'cns-network-simulator', 'Network Simulator', 'Asignación de IP, rutas, políticas y puertos publicados, evaluados en el modelo lógico', icons.simulator); }

  async run(): Promise<void> {
    try {
      const sim = await this.studio.simulate();
      const t = this.studio.topology;
      this.results = this.tests.map(x => trace(t, sim, x.from, x.to, x.protocol, x.port));
      for (const m of t.portMappings) this.results.push(tracePortMapping(t, sim, m.hostPort, m.protocol));
      notify.ok(`Simulación lista: ${sim.leases.length} interfaces, ${this.results.length} pruebas.`);
    } catch (e) { notify.error((e as Error).message); }
    this.rerender();
  }

  render(): void {
    const t = this.studio.topology, sim = this.studio.simulation;
    const ctrs = t.nodes.filter(n => n.kind === 'container');
    const targets = t.nodes.filter(n => n.kind === 'container' || n.kind === 'external');
    const label = (id: string) => { const n = t.nodes.find(x => x.id === id); return n && (n.kind === 'container' || n.kind === 'external') ? n.label : '?'; };
    if (!this.tests.length && ctrs.length >= 2) this.tests = [{ from: ctrs[0].id, to: ctrs[1].id, protocol: 'tcp', port: ctrs[1].kind === 'container' ? ctrs[1].ports[0] : undefined }];
    const stage = h('div', { class: 'cns-stage', 'data-testid': 'cns-sim-stage' }, ...ctrs.map(c => {
      const leases = sim?.leases.filter(l => l.containerId === c.id) ?? [];
      const state = !sim ? 'idle' : leases.some(l => l.error) ? 'blocked' : leases.some(l => l.addresses.length) ? 'ok' : 'unknown';
      return h('figure', { class: 'cns-stage__item' }, h('span', { html: containerArt('#2BC9FF', 72, state as 'ok') }), h('figcaption', null, h('strong', null, c.kind === 'container' ? c.label : ''),
        ...leases.map(l => h('small', null, `${l.ifName}: ${l.addresses.join(', ') || l.error || '—'}`))));
    }));
    const pm = t.portMappings.map((m, i) => [select(ctrs.map(c => [c.id, c.kind === 'container' ? c.label : '']), m.containerId, v => this.studio.update('sim', tt => { tt.portMappings[i].containerId = v; })),
      input(String(m.hostPort), v => this.studio.update('sim', tt => { tt.portMappings[i].hostPort = Number(v); }), { inputMode: 'numeric', 'aria-label': 'Puerto del host' }),
      input(String(m.containerPort), v => this.studio.update('sim', tt => { tt.portMappings[i].containerPort = Number(v); }), { inputMode: 'numeric', 'aria-label': 'Puerto del contenedor' }),
      select([['tcp', 'TCP'], ['udp', 'UDP'], ['sctp', 'SCTP']], m.protocol, v => this.studio.update('sim', tt => { tt.portMappings[i].protocol = v as 'tcp'; })),
      input(m.hostIP ?? '', v => this.studio.update('sim', tt => { tt.portMappings[i].hostIP = v.trim() || undefined; }), { placeholder: '0.0.0.0', 'aria-label': 'IP del host' }),
      button('Quitar', () => this.studio.update('sim', tt => { tt.portMappings.splice(i, 1); }), 'ghost')]);
    const testRows = this.tests.map((x, i) => [select(ctrs.map(c => [c.id, c.kind === 'container' ? c.label : '']), x.from, v => { x.from = v; }), select(targets.map(c => [c.id, c.kind === 'container' || c.kind === 'external' ? c.label : '']), x.to, v => { x.to = v; }),
      select([['tcp', 'TCP'], ['udp', 'UDP'], ['sctp', 'SCTP'], ['icmp', 'ICMP']], x.protocol, v => { x.protocol = v as 'tcp'; }), input(x.port ? String(x.port) : '', v => { x.port = v ? Number(v) : undefined; }, { inputMode: 'numeric', 'aria-label': 'Puerto' }),
      button('Quitar', () => { this.tests.splice(i, 1); this.rerender(); }, 'ghost')]);
    clear(this.body,
      simNotice('El simulador evalúa el modelo lógico: no ejecuta contenedores ni envía paquetes. Que no encuentre conflictos no prueba que la red sea segura; el kernel y el runtime pueden comportarse distinto (ver documentación).'),
      h('div', { class: 'cns-row' }, button('Ejecutar simulación', () => void this.run(), 'primary', { 'data-testid': 'cns-sim-run' }), sim ? badge(`última: ${new Date(sim.at).toLocaleTimeString()}`, 'sim') : badge('sin ejecutar', 'muted'),
        button('Guardar escenario', () => void this.saveScenario()), button('Abrir escenario…', () => void this.openScenario()), button('Informe (Markdown)', () => void this.report(), 'ghost', { 'data-testid': 'cns-sim-report' })),
      ctrs.length ? stage : h('div', { class: 'cns-empty' }, 'Diseña contenedores y redes en el Network Designer para simularlos.'),
      sim ? section('Asignaciones simuladas', table(['Contenedor', 'Interfaz', 'Red', 'Direcciones', 'Gateway', 'IPAM', 'Estado'], sim.leases.map(l => [l.container, l.ifName, l.network, h('code', null, l.addresses.join(', ') || '—'), l.gateways.join(', ') || '—', l.source, l.error ? badge(l.error, 'error') : badge('simulada', 'sim')]), { 'data-testid': 'cns-sim-leases' }),
        sim.findings.length ? h('ul', { class: 'cns-issues' }, ...sim.findings.map(f => h('li', { class: `is-${f.severity}` }, h('code', null, f.id), ` ${f.component}: ${f.message}`))) : null) : null,
      section('Publicación de puertos (portmap)', pm.length ? table(['Contenedor', 'Puerto host', 'Puerto contenedor', 'Protocolo', 'IP del host', ''], pm) : h('p', { class: 'cns-muted' }, 'Sin publicaciones.'),
        ctrs.length ? button('Añadir publicación', () => this.studio.update('sim', tt => { tt.portMappings.push({ containerId: ctrs[0].id, hostPort: 8080, containerPort: ctrs[0].kind === 'container' ? ctrs[0].ports[0] ?? 80 : 80, protocol: 'tcp' }); })) : null),
      section('Pruebas de tráfico', testRows.length ? table(['Origen', 'Destino', 'Protocolo', 'Puerto', ''], testRows) : h('p', { class: 'cns-muted' }, 'Añade pruebas entre contenedores o hacia un host externo.'),
        ctrs.length ? button('Añadir prueba', () => { this.tests.push({ from: ctrs[0].id, to: targets[targets.length - 1].id, protocol: 'tcp', port: 80 }); this.rerender(); }) : null),
      this.results.length ? section('Resultados', ...this.results.map(r => h('details', { class: `cns-trace cns-trace--${r.verdict}`, open: r.verdict !== 'reachable', 'data-testid': 'cns-sim-result' },
        h('summary', null, badge(r.verdict === 'reachable' ? 'alcanzable' : r.verdict === 'blocked' ? 'bloqueado' : 'indeterminado', r.verdict === 'reachable' ? 'ok' : r.verdict === 'blocked' ? 'error' : 'warn'), ` ${r.from} → ${r.to} ${r.protocol}${r.port ? '/' + r.port : ''}`),
        h('ol', { class: 'cns-hops' }, ...r.hops.map(x => h('li', { class: `is-${x.result}` }, h('strong', null, x.component), ': ', x.evidence))),
        r.cause ? h('p', null, h('strong', null, 'Causa probable: '), r.cause) : null, r.fix ? h('p', null, h('strong', null, 'Acción: '), r.fix) : null))) : null);
    void label;
  }

  private scenarioText(): string { return JSON.stringify({ schema: 'hashcod.cns/scenario', version: 1, savedAt: new Date().toISOString(), topology: JSON.parse(serialize(this.studio.topology)), tests: this.tests, results: this.results, simulation: this.studio.simulation }, null, 2) + '\n'; }
  private async saveScenario(): Promise<void> {
    const name = window.prompt('Nombre del escenario:', `${this.studio.topology.name} ${new Date().toISOString().slice(0, 10)}`);
    if (!name) return;
    try { const p = await this.studio.files.write(`${this.studio.settings.current.projectFolder}/escenarios/${safeName(name)}.cnsscenario.json`, this.scenarioText()); notify.ok(`Escenario guardado en ${p}`); } catch (e) { notify.error((e as Error).message); }
  }
  private async openScenario(): Promise<void> {
    const list = await this.studio.files.list(`${this.studio.settings.current.projectFolder}/escenarios`, '.cnsscenario.json');
    const p = window.prompt(list.length ? `Escenarios:\n${list.join('\n')}\n\nRuta a abrir:` : 'No hay escenarios guardados. Ruta:', list[0] ?? '');
    if (!p) return;
    try {
      const o = JSON.parse(await this.studio.files.read(p));
      if (o.schema !== 'hashcod.cns/scenario') throw new Error('No es un escenario de Container Network Studio.');
      const d = deserialize(JSON.stringify(o.topology));
      if (!d.ok) throw new Error(d.error);
      this.studio.replace(d.topology, null, 'scenario');
      this.tests = Array.isArray(o.tests) ? o.tests : []; this.results = [];
      notify.ok(`Escenario ${p} cargado: vuelve a ejecutar la simulación para recalcular.`);
    } catch (e) { notify.error((e as Error).message); }
  }
  private async report(): Promise<void> {
    const t = this.studio.topology, sim = this.studio.simulation;
    if (!sim) return void notify.warn('Ejecuta la simulación primero.');
    const lines = [`# Simulación — ${t.name}`, '', `Fecha: ${sim.at}`, '', '> Modelo lógico: no se ejecutaron contenedores ni se enviaron paquetes. No prueba que la red sea segura.', '', '## Asignaciones', '', '| Contenedor | Interfaz | Red | Direcciones | Gateway | Estado |', '|---|---|---|---|---|---|',
      ...sim.leases.map(l => `| ${l.container} | ${l.ifName} | ${l.network} | ${l.addresses.join(', ') || '—'} | ${l.gateways.join(', ') || '—'} | ${l.error ?? 'simulada'} |`), '', '## Pruebas', '',
      ...this.results.flatMap(r => [`### ${r.from} → ${r.to} ${r.protocol}${r.port ? '/' + r.port : ''}: ${r.verdict}`, '', ...r.hops.map(x => `- ${x.result.toUpperCase()} · ${x.component}: ${x.evidence}`), ...(r.cause ? ['', `Causa probable: ${r.cause}`] : []), ...(r.fix ? [`Acción: ${r.fix}`] : []), ''])];
    const p = await this.studio.files.write(`${this.studio.settings.current.projectFolder}/informes/${safeName(t.name)}-simulacion.md`, lines.join('\n') + '\n');
    notify.ok(`Informe guardado en ${p}`);
    download(`${safeName(t.name)}-simulacion.md`, lines.join('\n') + '\n', 'text/markdown');
  }
}
