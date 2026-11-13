// Network Diagnostics Center: runs every analyser over the design (topology validation, CNI validation of each network with the
// studio's checks and the official libcni, address simulation, firewall analysis, reachability of declared services and runtime
// status), classifies the findings, shows details and suggestions, keeps a history (this browser) with real dates, compares two
// runs and exports reports (JSON and Markdown) and evidence files.
import { ToolPanel } from '../../ui/panel';
import { badge, button, clear, download, h, section, select, table } from '../../ui/dom';
import type { Studio } from '../../shared/workspace';
import type { Finding } from '../../shared/models';
import { icons } from '../../launcher/registerIcons';
import { validateCniText, validateTopology } from '../../core/networkValidator';
import { buildConfList } from '../../core/topologyManager';
import { analyze } from '../../core/firewall';
import { trace } from '../../core/simulationEngine';
import { byCategory, CATALOG, compare, makeRun, toJSON, toMarkdown, type Run } from '../../core/diagnostics';
import { libcniValidate } from '../../integrations/cni';
import { notify } from '../../shared/notifications';
import { safeName } from '../../integrations/jupyterlab';

const CAT: Record<string, string> = { config: 'Configuración', ip: 'Direcciones IP', firewall: 'Reglas', route: 'Rutas', connectivity: 'Conectividad', runtime: 'Runtime', cni: 'Compatibilidad CNI' };

export async function runDiagnostics(studio: Studio): Promise<Run> {
  const t0 = Date.now(), t = studio.topology, f: Finding[] = [];
  f.push(...validateTopology(t));
  for (const n of t.networks) {
    const text = JSON.stringify(buildConfList(n));
    for (const i of validateCniText(text).issues) f.push({ id: i.severity === 'error' ? 'CNS-CFG-020' : 'CNS-CFG-021', severity: i.severity, category: 'cni', component: `${n.name} ${i.path}`, message: i.message, origin: 'design' });
    try { const r = await libcniValidate(text); for (const e of r.errors) f.push({ id: 'CNS-CFG-002', severity: 'error', category: 'cni', component: n.name, message: e, cause: 'La biblioteca oficial libcni / host-local rechaza la configuración.', fix: 'Corrígela en el CNI Configuration Editor.', origin: 'design' }); }
    catch (e) { f.push({ id: 'CNS-RT-002', severity: 'warning', category: 'runtime', component: 'motor libcni', message: (e as Error).message, origin: 'design' }); }
  }
  for (const x of analyze(t.firewall.rules, t.firewall.defaultAction)) f.push({ id: x.id, severity: x.kind === 'risk' || x.kind === 'redundant' ? 'warning' : 'error', category: 'firewall', component: x.rule, message: x.message, origin: 'design' });
  const sim = await studio.simulate();
  f.push(...sim.findings);
  const ctrs = t.nodes.filter(n => n.kind === 'container');
  for (const a of ctrs) for (const b of ctrs) {
    if (a.id === b.id || b.kind !== 'container' || !b.ports.length) continue;
    const tr = trace(t, sim, a.id, b.id, 'tcp', b.ports[0]);
    if (tr.verdict === 'blocked' && tr.cause && !/redes distintas/.test(tr.cause)) f.push({ id: 'CNS-CON-002', severity: 'warning', category: 'connectivity', component: `${tr.from} → ${tr.to}:${b.ports[0]}`, message: 'Destino inaccesible según el modelo.', evidence: tr.hops.map(h => `${h.component}: ${h.evidence}`).join(' → '), cause: tr.cause, fix: tr.fix, origin: 'simulation' });
    if (tr.verdict === 'unknown') f.push({ id: 'CNS-CON-003', severity: 'info', category: 'connectivity', component: `${tr.from} → ${tr.to}:${b.ports[0]}`, message: 'El modelo no puede decidir la conectividad.', evidence: tr.hops.map(h => `${h.component}: ${h.evidence}`).join(' → '), origin: 'simulation' });
  }
  const rt = await studio.runtimeStatus(true);
  f.push({ id: 'CNS-RT-001', severity: 'info', category: 'runtime', component: 'runtime', message: rt.mode === 'runtime' ? `Runtime disponible: ${rt.adapters.filter(a => a.available).map(a => a.name).join(', ')}` : 'Sin runtime: modo local (diseño, validación y simulación).', evidence: rt.reason, origin: rt.mode === 'runtime' ? 'runtime' : 'design' });
  return makeRun(f, t0, 'Network Diagnostics Center');
}

export class DiagnosticsCenterPanel extends ToolPanel {
  private sev = ''; private cat = ''; private current: Run | null = null; private cmpA = ''; private cmpB = ''; private busy = false;
  constructor(studio: Studio) { super(studio, 'cns-diagnostics-center', 'Network Diagnostics Center', 'Errores, conflictos, reglas, rutas, conectividad, runtime y compatibilidad CNI en un solo informe', icons.diagnostics); }
  protected refresh(reason: string): void { if (reason === 'diagnostics' || reason === 'saved') this.rerender(); }
  async run(): Promise<void> {
    if (this.busy) return; this.busy = true; this.rerender();
    try { this.current = await runDiagnostics(this.studio); this.studio.addRun(this.current); notify.ok(`Diagnóstico: ${this.current.summary.error} errores, ${this.current.summary.warning} avisos.`); }
    catch (e) { notify.error((e as Error).message); }
    this.busy = false; this.rerender();
  }
  render(): void {
    const run = this.current ?? this.studio.runs[0] ?? null;
    const shown = run ? run.findings.filter(f => (!this.sev || f.severity === this.sev) && (!this.cat || f.category === this.cat)) : [];
    const cats = run ? byCategory(run.findings) : {};
    const runs = this.studio.runs;
    clear(this.body,
      h('div', { class: 'cns-row' }, button(this.busy ? 'Ejecutando…' : 'Ejecutar diagnósticos', () => void this.run(), 'primary', { disabled: this.busy, 'data-testid': 'cns-diag-run' }),
        run ? badge(`${run.summary.error} errores`, run.summary.error ? 'error' : 'ok') : null, run ? badge(`${run.summary.warning} avisos`, run.summary.warning ? 'warn' : 'ok') : null, run ? badge(`${run.summary.info} informativos`, 'info') : null,
        run ? h('span', { class: 'cns-muted' }, `${run.id} · ${new Date(run.at).toLocaleString()} · ${run.durationMs} ms`) : null),
      !run ? h('div', { class: 'cns-empty' }, 'Ejecuta los diagnósticos para revisar el diseño completo.') : section('Incidencias',
        h('div', { class: 'cns-row' }, select([['', 'Todas las severidades'], ['error', 'Errores'], ['warning', 'Avisos'], ['info', 'Informativos']], this.sev, v => { this.sev = v; this.rerender(); }, { 'aria-label': 'Severidad', 'data-testid': 'cns-diag-sev' }),
          select([['', 'Todas las categorías'], ...Object.keys(cats).map(c => [c, `${CAT[c] ?? c} (${cats[c].length})`] as [string, string])], this.cat, v => { this.cat = v; this.rerender(); }, { 'aria-label': 'Categoría' }),
          button('Exportar JSON', () => this.export(run, 'json')), button('Exportar Markdown', () => this.export(run, 'md'), '', { 'data-testid': 'cns-diag-md' }), button('Guardar evidencia', () => void this.evidence(run), 'ghost')),
        shown.length ? h('ul', { class: 'cns-findings', 'data-testid': 'cns-diag-findings' }, ...shown.map(f => h('li', { class: `is-${f.severity}` }, h('details', null,
          h('summary', null, badge(f.severity === 'error' ? 'error' : f.severity === 'warning' ? 'aviso' : 'info', f.severity === 'error' ? 'error' : f.severity === 'warning' ? 'warn' : 'info'), ' ', h('code', null, f.id), ` ${CATALOG[f.id] ?? ''} · ${f.component}`),
          h('p', null, f.message), f.evidence ? h('p', null, h('strong', null, 'Evidencia: '), f.evidence) : null, f.cause ? h('p', null, h('strong', null, 'Causa probable: '), f.cause) : null,
          f.fix ? h('p', { class: 'cns-suggest' }, h('strong', null, 'Sugerencia: '), f.fix) : null, h('p', { class: 'cns-muted' }, `Origen: ${f.origin === 'simulation' ? 'simulación' : f.origin === 'runtime' ? 'runtime real' : 'diseño'} · categoría ${CAT[f.category] ?? f.category}`))))) : h('p', { class: 'cns-muted' }, 'Ninguna incidencia con este filtro.')),
      section('Historial', runs.length ? table(['Ejecución', 'Fecha', 'Errores', 'Avisos', 'Info', 'Fuente', ''], runs.map(r => [h('code', null, r.id), new Date(r.at).toLocaleString(), String(r.summary.error), String(r.summary.warning), String(r.summary.info), r.source, button('Ver', () => { this.current = r; this.rerender(); }, 'ghost')]), { 'data-testid': 'cns-diag-history' }) : h('p', { class: 'cns-muted' }, 'Aún no hay ejecuciones.'),
        runs.length >= 2 ? h('div', { class: 'cns-row' }, select(runs.map(r => [r.id, `${new Date(r.at).toLocaleString()} (${r.id.slice(-4)})`]), this.cmpA || runs[1].id, v => { this.cmpA = v; }, { 'aria-label': 'Ejecución anterior' }),
          select(runs.map(r => [r.id, `${new Date(r.at).toLocaleString()} (${r.id.slice(-4)})`]), this.cmpB || runs[0].id, v => { this.cmpB = v; }, { 'aria-label': 'Ejecución posterior' }), button('Comparar', () => this.compare(), '', { 'data-testid': 'cns-diag-compare' })) : null,
        h('div', { class: 'cns-compare', 'data-testid': 'cns-diag-diff' }), runs.length ? button('Borrar historial', () => { if (window.confirm('¿Borrar el historial de diagnósticos de este navegador?')) this.studio.clearRuns(); }, 'ghost') : null));
  }
  private compare(): void {
    const runs = this.studio.runs, a = runs.find(r => r.id === (this.cmpA || runs[1].id)), b = runs.find(r => r.id === (this.cmpB || runs[0].id));
    const box = this.node.querySelector('.cns-compare') as HTMLElement;
    if (!a || !b || !box) return;
    const [older, newer] = Date.parse(a.at) <= Date.parse(b.at) ? [a, b] : [b, a];
    const c = compare(older, newer);
    clear(box, h('p', null, `De ${new Date(older.at).toLocaleString()} a ${new Date(newer.at).toLocaleString()}: `, badge(`${c.fixed.length} resueltas`, 'ok'), ' ', badge(`${c.added.length} nuevas`, c.added.length ? 'error' : 'ok'), ' ', badge(`${c.kept.length} siguen`, 'muted')),
      h('ul', { class: 'cns-diff' }, ...c.fixed.map(f => h('li', { class: 'is-removed' }, `✓ ${f.id} ${f.component}`)), ...c.added.map(f => h('li', { class: 'is-added' }, `+ ${f.id} ${f.component}: ${f.message}`))));
  }
  private async export(run: Run, kind: 'json' | 'md'): Promise<void> {
    const name = safeName(this.studio.topology.name), text = kind === 'json' ? toJSON(run, this.studio.topology.name) : toMarkdown(run, this.studio.topology.name);
    const p = await this.studio.files.write(`${this.studio.settings.current.projectFolder}/diagnosticos/${name}-${run.id}.${kind}`, text);
    download(`${name}-${run.id}.${kind}`, text, kind === 'json' ? 'application/json' : 'text/markdown');
    notify.ok(`Informe guardado en ${p}`);
  }
  private async evidence(run: Run): Promise<void> {
    const p = await this.studio.files.write(`${this.studio.settings.current.projectFolder}/diagnosticos/evidencia-${run.id}.json`, JSON.stringify({ run: JSON.parse(toJSON(run, this.studio.topology.name)), topology: this.studio.topology, simulation: this.studio.simulation }, null, 2) + '\n');
    notify.ok(`Evidencia guardada en ${p}`);
  }
}
