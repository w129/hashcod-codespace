// Firewall Rules Studio: edits the design's access policy (ordered allow/deny rules + default action), checks every field, finds
// contradictions, redundant and shadowed rules and risky openings, tests flows, simulates the container-to-container matrix,
// compares against a saved baseline before applying and exports the policy. It is a SIMULATION: nothing touches iptables,
// nftables or firewalld, and the export states what the CNI firewall plugin can and cannot express.
import { ToolPanel, simNotice } from '../../ui/panel';
import { badge, button, clear, download, field, h, input, section, select, table } from '../../ui/dom';
import type { Studio } from '../../shared/workspace';
import type { FirewallRule } from '../../shared/models';
import { newId } from '../../shared/models';
import { icons } from '../../launcher/registerIcons';
import { analyze, cniFirewallHint, diff, evaluate, ruleErrors, type Flow } from '../../core/firewall';
import { trace } from '../../core/simulationEngine';
import { notify } from '../../shared/notifications';
import { safeName } from '../../integrations/jupyterlab';

const PROTOS: [string, string][] = [['tcp', 'TCP'], ['udp', 'UDP'], ['sctp', 'SCTP'], ['icmp', 'ICMP'], ['any', 'Cualquiera']];

export class FirewallStudioPanel extends ToolPanel {
  private test: Flow = { direction: 'ingress', protocol: 'tcp', source: '10.10.0.2', destination: '10.10.0.3', destinationPort: 80 };
  private testResult: HTMLElement | null = null;
  constructor(studio: Studio) { super(studio, 'cns-firewall-studio', 'Firewall Rules Studio', 'Reglas de acceso, contradicciones, redundancias y pruebas de tráfico simuladas', icons.firewall); }

  private upd(fn: (rules: FirewallRule[], fw: { defaultAction: 'allow' | 'deny' }) => void): void { this.studio.update('firewall', t => fn(t.firewall.rules, t.firewall)); }

  render(): void {
    const fw = this.studio.topology.firewall;
    const issues = analyze(fw.rules, fw.defaultAction);
    const rows = fw.rules.map((r, i) => {
      const e = ruleErrors(r);
      const set = <K extends keyof FirewallRule>(k: K) => (v: string) => this.upd(rules => { const x = rules[i]; (x as unknown as Record<string, unknown>)[k] = k === 'priority' ? Number(v) : v; });
      const cell = (k: 'source' | 'destination' | 'sourcePort' | 'destinationPort' | 'priority', ph = '') => h('div', { class: e[k] ? 'cns-cell cns-cell--error' : 'cns-cell' },
        input(String(r[k] ?? ''), set(k), { placeholder: ph, 'aria-label': `${k} de ${r.id}`, 'aria-invalid': e[k] ? 'true' : undefined }), e[k] ? h('em', { class: 'cns-field__error' }, e[k]) : null);
      const mine = issues.filter(x => x.rule === r.id);
      return [h('label', { class: 'cns-check' }, h('input', { type: 'checkbox', checked: r.enabled, 'aria-label': `Activar ${r.id}`, on: { change: ev => this.upd(rules => { rules[i].enabled = (ev.target as HTMLInputElement).checked; }) } }), h('code', null, r.id)),
        cell('priority'), select([['ingress', 'Entrada'], ['egress', 'Salida']], r.direction, set('direction'), { 'aria-label': `Dirección de ${r.id}` }), select(PROTOS, r.protocol, set('protocol'), { 'aria-label': `Protocolo de ${r.id}` }),
        cell('source', 'any'), cell('sourcePort', 'any'), cell('destination', 'any'), cell('destinationPort', 'any'),
        select([['allow', 'Permitir'], ['deny', 'Denegar']], r.action, set('action'), { 'aria-label': `Acción de ${r.id}` }),
        h('div', { class: 'cns-cell' }, ...mine.map(x => badge(x.kind === 'redundant' ? 'redundante' : x.kind === 'shadowed' ? 'nunca se aplica' : x.kind === 'contradiction' ? 'contradicción' : x.kind === 'risk' ? 'riesgo' : 'no válida', x.kind === 'risk' || x.kind === 'redundant' ? 'warn' : 'error', x.message))),
        h('div', { class: 'cns-row cns-row--tight' }, button('↑', () => this.upd(rules => { if (i > 0) [rules[i - 1], rules[i]] = [rules[i], rules[i - 1]]; }), 'ghost', { 'aria-label': `Subir ${r.id}` }),
          button('Duplicar', () => this.upd(rules => { rules.splice(i + 1, 0, { ...r, id: newId('regla') }); }), 'ghost'), button('Borrar', () => this.upd(rules => { rules.splice(i, 1); }), 'ghost', { 'aria-label': `Borrar ${r.id}` }))];
    });
    this.testResult = h('div', { class: 'cns-result', 'data-testid': 'cns-fw-test-result', role: 'status' });
    const t = this.test;
    const baseline = this.studio.firewallBaseline;
    const d = baseline ? diff(baseline, fw) : null;
    const hint = cniFirewallHint(fw.rules, fw.defaultAction);
    clear(this.body,
      simNotice('Estas reglas son un modelo que se evalúa en tu navegador. No se aplican al sistema operativo ni a iptables, nftables o firewalld.'),
      section('Política', h('div', { class: 'cns-row' }, field('Acción por defecto', select([['allow', 'Permitir'], ['deny', 'Denegar']], fw.defaultAction, v => this.upd((_, f) => { f.defaultAction = v as 'allow'; }), { 'data-testid': 'cns-fw-default' })),
        button('Añadir regla', () => this.upd(rules => { rules.push({ id: newId('regla'), direction: 'ingress', protocol: 'tcp', source: 'any', destination: 'any', destinationPort: '', action: 'allow', priority: (rules.at(-1)?.priority ?? 0) + 10, enabled: true }); }), 'primary', { 'data-testid': 'cns-fw-add' })),
        fw.rules.length ? h('div', { class: 'cns-scroll' }, table(['Activa', 'Prioridad', 'Dirección', 'Protocolo', 'Origen', 'Puerto origen', 'Destino', 'Puerto destino', 'Acción', 'Análisis', ''], rows, { class: 'cns-table cns-table--rules', 'data-testid': 'cns-fw-rules' }))
          : h('p', { class: 'cns-muted' }, 'Sin reglas: todo el tráfico sigue la acción por defecto.'),
        h('p', { class: 'cns-muted' }, 'Orden de evaluación del simulador: menor prioridad primero; con la misma prioridad, el orden de la lista. La primera regla que coincide decide.')),
      section('Análisis', h('ul', { class: 'cns-issues', 'data-testid': 'cns-fw-issues' }, ...(issues.length ? issues.map(x => h('li', { class: `is-${x.kind === 'risk' || x.kind === 'redundant' ? 'warning' : 'error'}` }, h('code', null, x.id), ' ', x.message)) : [h('li', { class: 'is-ok' }, 'Sin contradicciones, redundancias ni riesgos detectados por el modelo.')])),
        h('p', { class: 'cns-muted' }, 'Que el modelo no encuentre problemas no prueba que la red sea segura.')),
      h('div', { class: 'cns-grid2' },
        section('Probar tráfico', h('div', { class: 'cns-grid4' },
          field('Dirección', select([['ingress', 'Entrada'], ['egress', 'Salida']], t.direction, v => { t.direction = v as Flow['direction']; this.runTest(); })),
          field('Protocolo', select(PROTOS.filter(p => p[0] !== 'any'), t.protocol, v => { t.protocol = v as Flow['protocol']; this.runTest(); })),
          field('Origen', input(t.source, v => { t.source = v.trim(); this.runTest(); }, { 'data-testid': 'cns-fw-test-src' })), field('Destino', input(t.destination, v => { t.destination = v.trim(); this.runTest(); }, { 'data-testid': 'cns-fw-test-dst' })),
          field('Puerto destino', input(String(t.destinationPort ?? ''), v => { t.destinationPort = v ? Number(v) : undefined; this.runTest(); }, { inputMode: 'numeric', 'data-testid': 'cns-fw-test-port' }))), this.testResult),
        section('Comparar antes de aplicar', h('p', { class: 'cns-muted' }, 'Fija la política actual como base, edítala y revisa qué cambia antes de exportarla.'),
          h('div', { class: 'cns-row' }, button('Fijar como base', () => { this.studio.firewallBaseline = JSON.parse(JSON.stringify(fw)); this.rerender(); notify.info('Política base fijada.'); }), baseline ? button('Quitar base', () => { this.studio.firewallBaseline = null; this.rerender(); }, 'ghost') : null),
          d ? h('ul', { class: 'cns-diff', 'data-testid': 'cns-fw-diff' }, d.defaultChanged ? h('li', { class: 'is-changed' }, `Acción por defecto: ${baseline!.defaultAction} → ${fw.defaultAction}`) : null,
            ...d.added.map(r => h('li', { class: 'is-added' }, `+ ${r.id}: ${r.action} ${r.protocol} ${r.source} → ${r.destination}:${r.destinationPort || 'any'}`)),
            ...d.removed.map(r => h('li', { class: 'is-removed' }, `− ${r.id}`)), ...d.changed.map(c => h('li', { class: 'is-changed' }, `~ ${c.after.id}: ${c.fields.join(', ')}`)),
            !d.added.length && !d.removed.length && !d.changed.length && !d.defaultChanged ? h('li', null, 'Sin cambios respecto de la base.') : null) : null)),
      this.matrix(),
      section('Exportar', h('p', { class: 'cns-muted' }, hint.note), h('p', null, 'Lo que el plugin CNI sí puede expresar de esta política: ', h('code', null, `"ingressPolicy": "${hint.ingressPolicy}"`)),
        h('div', { class: 'cns-row' }, button('Guardar política', async () => { const p = await this.studio.files.write(`${this.studio.settings.current.projectFolder}/firewall/${safeName(this.studio.topology.name)}.policy.json`, this.policyText()); notify.ok(`Política guardada en ${p}`); }),
          button('Descargar', () => download(`${safeName(this.studio.topology.name)}.policy.json`, this.policyText()), 'ghost'))));
    this.runTest();
  }

  private policyText(): string {
    const fw = this.studio.topology.firewall;
    return JSON.stringify({ schema: 'hashcod.cns/firewall-policy', version: 1, mode: 'simulation', topology: this.studio.topology.name, evaluation: 'priority asc, then list order; first match wins',
      defaultAction: fw.defaultAction, rules: fw.rules, cniFirewallPlugin: cniFirewallHint(fw.rules, fw.defaultAction), exportedAt: new Date().toISOString() }, null, 2) + '\n';
  }

  private runTest(): void {
    if (!this.testResult) return;
    const fw = this.studio.topology.firewall;
    const d = evaluate(fw.rules, fw.defaultAction, this.test);
    clear(this.testResult, badge(d.action === 'allow' ? 'PERMITIDO' : 'BLOQUEADO', d.action === 'allow' ? 'ok' : 'error'), ' ', d.reason, ' ', badge('simulado', 'sim'));
  }

  private matrix(): HTMLElement {
    const t = this.studio.topology, sim = this.studio.simulation;
    const ctrs = t.nodes.filter(n => n.kind === 'container');
    if (!sim || ctrs.length < 2) return section('Matriz de tráfico entre contenedores', h('p', { class: 'cns-muted' }, ctrs.length < 2 ? 'Hacen falta al menos dos contenedores en el diseño.' : 'Simula las direcciones para ver la matriz.'),
      ctrs.length >= 2 ? button('Simular direcciones', () => void this.studio.simulate().catch(e => notify.error((e as Error).message)), 'primary') : null);
    const head = ['Origen \\ destino', ...ctrs.map(c => (c.kind === 'container' ? c.label : ''))];
    const rows = ctrs.map(a => [a.kind === 'container' ? a.label : '', ...ctrs.map(b => {
      if (a.id === b.id) return '—';
      const port = b.kind === 'container' ? b.ports[0] : undefined;
      const tr = trace(t, sim, a.id, b.id, port ? 'tcp' : 'icmp', port);
      return h('span', { title: [tr.cause, ...tr.hops.map(x => `${x.component}: ${x.evidence}`)].filter(Boolean).join('\n') }, badge(tr.verdict === 'reachable' ? `✓ ${port ? port + '/tcp' : 'icmp'}` : tr.verdict === 'blocked' ? '✕ bloqueado' : '? indeterminado', tr.verdict === 'reachable' ? 'ok' : tr.verdict === 'blocked' ? 'error' : 'warn'));
    })]);
    return section('Matriz de tráfico entre contenedores (simulada)', table(head, rows, { 'data-testid': 'cns-fw-matrix' }), h('p', { class: 'cns-muted' }, 'Cada celda prueba el primer puerto que declara el destino (o ICMP). Pasa el ratón para ver la evidencia.'));
  }
}
