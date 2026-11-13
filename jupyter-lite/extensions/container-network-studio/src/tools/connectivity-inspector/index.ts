// Container Connectivity Inspector: explains why one container can or cannot reach another (or an external host) according to the
// design: interfaces, addresses, subnets, gateways, routes, ports, DNS and the access policy, each with evidence, probable cause
// and recommended action. In local mode it is static analysis over the simulation; a real diagnosis exists only through an
// authorised runtime adapter (and never scans external networks).
import { ToolPanel } from '../../ui/panel';
import { badge, button, clear, field, h, input, section, select, table } from '../../ui/dom';
import type { Studio } from '../../shared/workspace';
import { icons } from '../../launcher/registerIcons';
import { inspectPair, type Check } from '../../core/inspector';
import { makeRun } from '../../core/diagnostics';
import { containerArt, externalArt } from '../../ui/art';
import { apiJson } from '../../shared/apiClient';
import { notify } from '../../shared/notifications';
import type { Finding } from '../../shared/models';

export class ConnectivityInspectorPanel extends ToolPanel {
  private from = ''; private to = ''; private protocol: 'tcp' | 'udp' | 'sctp' | 'icmp' = 'tcp'; private port = '';
  private checks: Check[] = [];
  private runtimeDiag = false;
  constructor(studio: Studio) {
    super(studio, 'cns-connectivity-inspector', 'Container Connectivity Inspector', 'Por qué un contenedor llega o no a otro: direcciones, subredes, rutas, puertos, DNS, gateways y reglas', icons.inspector);
    void studio.runtimeStatus().then(s => { this.runtimeDiag = s.mode === 'runtime' && s.realOperationsEnabled && s.adapters.some(a => a.available && a.operations.includes('diagnose')); if (this.isAttached) this.rerender(); });
  }
  async inspect(): Promise<void> {
    const sim = this.studio.simulation ?? await this.studio.simulate().catch(e => { notify.error((e as Error).message); return null; });
    if (!sim) return;
    this.checks = inspectPair(this.studio.topology, sim, this.from, this.to, this.protocol, this.port ? Number(this.port) : undefined);
    this.rerender();
  }
  render(): void {
    const t = this.studio.topology;
    const ctrs = t.nodes.filter(n => n.kind === 'container'), targets = t.nodes.filter(n => n.kind === 'container' || n.kind === 'external');
    if (!this.from && ctrs[0]) this.from = ctrs[0].id;
    if (!this.to && targets[1]) this.to = targets[1].id;
    const lbl = (n: (typeof targets)[number]) => (n.kind === 'container' || n.kind === 'external' ? n.label : '');
    const src = t.nodes.find(n => n.id === this.from), dst = t.nodes.find(n => n.id === this.to);
    const verdict = this.checks.find(c => c.component === 'ruta completa (modelo)');
    clear(this.body,
      ctrs.length < 1 || targets.length < 2 ? h('div', { class: 'cns-empty' }, 'Hacen falta un contenedor y otro destino en el diseño.') : section('Qué analizar',
        h('div', { class: 'cns-grid4' }, field('Origen', select(ctrs.map(c => [c.id, lbl(c)]), this.from, v => { this.from = v; }, { 'data-testid': 'cns-insp-from' })), field('Destino', select(targets.map(c => [c.id, lbl(c)]), this.to, v => { this.to = v; }, { 'data-testid': 'cns-insp-to' })),
          field('Protocolo', select([['tcp', 'TCP'], ['udp', 'UDP'], ['sctp', 'SCTP'], ['icmp', 'ICMP']], this.protocol, v => { this.protocol = v as 'tcp'; })), field('Puerto', input(this.port, v => { this.port = v.trim(); }, { inputMode: 'numeric', 'data-testid': 'cns-insp-port' }))),
        h('div', { class: 'cns-row' }, button('Analizar (modelo local)', () => void this.inspect(), 'primary', { 'data-testid': 'cns-insp-run' }),
          button('Diagnóstico real (runtime)', () => void this.realDiagnosis(), '', { disabled: !this.runtimeDiag, title: this.runtimeDiag ? 'Mediante el adaptador autorizado del servidor' : 'Necesita un runtime disponible y operaciones reales habilitadas en la extensión de servidor (desactivadas por defecto).' }),
          this.checks.length ? button('Guardar en Diagnostics Center', () => this.toDiagnostics(), 'ghost') : null)),
      src && dst ? h('div', { class: 'cns-pair' }, h('span', { html: containerArt('#2BC9FF', 64, verdict ? (verdict.result === 'ok' ? 'ok' : verdict.result === 'fail' ? 'blocked' : 'unknown') : 'idle') }), h('span', { class: 'cns-pair__arrow', 'aria-hidden': 'true' }, '→'),
        h('span', { html: dst.kind === 'external' ? externalArt(52) : containerArt('#A97BFF', 64) }), verdict ? badge(verdict.result === 'ok' ? 'alcanzable según el modelo' : verdict.result === 'fail' ? 'no alcanzable según el modelo' : 'indeterminado', verdict.result === 'ok' ? 'ok' : verdict.result === 'fail' ? 'error' : 'warn') : null) : null,
      this.checks.length ? section('Resultados', table(['Componente analizado', 'Resultado', 'Evidencia', 'Causa probable', 'Acción recomendada'], this.checks.map(c => [c.component, badge(c.result === 'ok' ? 'correcto' : c.result === 'fail' ? 'falla' : c.result === 'warn' ? 'revisar' : 'info', c.result === 'ok' ? 'ok' : c.result === 'fail' ? 'error' : c.result === 'warn' ? 'warn' : 'info'), c.evidence, c.cause ?? '', c.fix ?? '']), { 'data-testid': 'cns-insp-results' }),
        h('p', { class: 'cns-muted' }, 'Análisis estático del diseño y de la simulación (origen: simulación). No se envió tráfico ni se exploraron redes.')) : null);
  }
  private toDiagnostics(): void {
    const findings: Finding[] = this.checks.filter(c => c.result === 'fail' || c.result === 'warn').map(c => ({ id: c.result === 'fail' ? 'CNS-CON-002' : 'CNS-CON-003', severity: c.result === 'fail' ? 'error' : 'warning', category: 'connectivity', component: c.component, message: c.evidence, cause: c.cause, fix: c.fix, origin: 'simulation' }));
    this.studio.addRun(makeRun(findings, Date.now(), 'Connectivity Inspector'));
    notify.ok('Resultado guardado en el historial del Diagnostics Center.');
  }
  private async realDiagnosis(): Promise<void> {
    try { const r = await apiJson<{ checks: Check[] }>('diagnose', { from: this.from, to: this.to, protocol: this.protocol, port: this.port ? Number(this.port) : null }); this.checks = r.checks; this.rerender(); }
    catch (e) { notify.error(`Diagnóstico real no disponible: ${(e as Error).message}`); }
  }
}
