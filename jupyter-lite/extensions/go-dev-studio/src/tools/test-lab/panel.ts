// Go Test Lab: finds the Test*/Benchmark* functions of a package, runs all of them, one test or one subtest, or the benchmarks,
// with the real testing package (go test -v semantics, results structured like go test -json), shows pass / fail / skip with
// durations and output, keeps a history of runs, and can be stopped at any moment (the run's worker is terminated).
// Coverage needs the compiler's instrumentation, which the interpreter does not have: no percentage is ever shown.
// GoLand references: run-test-debug/tip002 (create and run tests), tip004 (benchmarks), tip007 (subtests), tip009 (suites).
import { PathExt } from '@jupyterlab/coreutils';
import { icons } from '../../launcher/registerIcons';
import { RunnerJob } from '../../shared/apiClient';
import { logDiagnostic } from '../../shared/notifications';
import { current } from '../../shared/settings';
import { ToolPanel, badge, button, clear, emptyState, errorState, field, fmtMs, h, input, loadingState, plural, select } from '../../shared/ui';
import { activeGoEditor, dirOf, runnerProgram, type ToolContext } from '../../shared/workspace';
import { TestParser, runPattern, type Report, type TestNode } from './parse';

interface HistoryItem { at: number; dir: string; what: string; passed: number; failed: number; skipped: number; ms: number; ok: boolean; }
const HISTORY_KEY = 'godev.testlab.history';

function readHistory(): HistoryItem[] { try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'); } catch { return []; } }
function writeHistory(items: HistoryItem[]): void { try { localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, current.testHistory))); } catch { /* storage unavailable */ } }

export class TestLabPanel extends ToolPanel {
  private dir = input('', { placeholder: 'carpeta del paquete' });
  private benchtime = select([['100x', '100 iteraciones'], ['1000x', '1000 iteraciones'], ['200ms', '200 ms'], ['1s', '1 s']], '1000x');
  private funcs = h('div', { class: 'godev-card' });
  private results = h('div', { class: 'godev-card godev-results' });
  private consoleEl = h('pre', { class: 'godev-console', 'aria-label': 'Salida' });
  private coverage = h('div', { class: 'godev-card' });
  private history = h('div', { class: 'godev-card' });
  private job: RunnerJob | null = null;
  private stopBtn: HTMLButtonElement;
  private discoverSeq = 0;

  constructor(private ctx: ToolContext) {
    super('godev-testlab', 'Go Test Lab', 'Pruebas, subpruebas y benchmarks con el paquete testing de Go, en el navegador.', icons.testLab);
    this.stopBtn = button('Detener', () => this.job?.stop(), { kind: 'danger', disabled: true });
    this.toolbar.append(
      field('Paquete', this.dir),
      button('Buscar pruebas', () => void this.discover(), { kind: 'ghost' }),
      button('Ejecutar todas', () => void this.run('', ''), { kind: 'primary' }),
      button('Benchmarks', () => void this.run('^$', '.'), { title: 'go test -run=^$ -bench=.' }),
      field('Duración', this.benchtime),
      this.stopBtn,
    );
    clear(this.coverage, h('h3', { class: 'godev-card__title' }, 'Cobertura'), h('p', { class: 'godev-muted' }, 'No disponible: go test -cover necesita que el compilador instrumente el código, y en el navegador las pruebas corren en un intérprete. No se muestra ningún porcentaje.'));
    this.body.append(h('div', { class: 'godev-split' }, h('div', null, this.results, h('div', { class: 'godev-card' }, h('h3', { class: 'godev-card__title' }, 'Consola'), this.consoleEl)), h('div', null, this.funcs, this.coverage, this.history)));
    this.useActiveDir();
    this.renderHistory();
    clear(this.results, emptyState('Sin ejecuciones todavía', 'Elige el paquete (la carpeta) y pulsa «Ejecutar todas».'));
  }

  private useActiveDir(): void {
    const ed = activeGoEditor(this.ctx);
    this.dir.value = ed ? dirOf(ed.path) : this.ctx.browser.model.path;
    void this.discover();
  }

  protected onAfterShow(): void { if (!this.dir.value) this.useActiveDir(); }
  protected onAfterAttach(): void { if (!this.dir.value) this.useActiveDir(); }

  private async discover(): Promise<void> {
    const id = ++this.discoverSeq; // only the latest request may paint: an older, slower one must not overwrite it
    clear(this.funcs, h('h3', { class: 'godev-card__title' }, 'Funciones de prueba'), loadingState('Leyendo el paquete…'));
    const job = new RunnerJob({});
    try {
      const prog = await runnerProgram(this.ctx, this.dir.value.trim());
      const res = (await job.start('tests', prog)) as { tests: string[]; benchmarks: string[] };
      if (id !== this.discoverSeq) return;
      clear(this.funcs, h('h3', { class: 'godev-card__title' }, 'Funciones de prueba'));
      if (!res.tests?.length && !res.benchmarks?.length) {
        this.funcs.append(emptyState('Sin pruebas', 'Este paquete no tiene funciones TestXxx ni BenchmarkXxx en archivos _test.go. Créalas con Go File Creator (Pruebas con subpruebas).'));
        return;
      }
      this.funcs.append(h('ul', { class: 'godev-list' },
        ...(res.tests ?? []).map(t => h('li', { class: 'godev-row' }, badge('prueba', 'info'), h('code', null, t), button('Ejecutar', () => void this.run(runPattern(t), ''), { kind: 'ghost' }))),
        ...(res.benchmarks ?? []).map(b => h('li', { class: 'godev-row' }, badge('benchmark', 'muted'), h('code', null, b), button('Medir', () => void this.run('^$', runPattern(b)), { kind: 'ghost' })))));
    } catch (e) {
      if (id !== this.discoverSeq) return;
      clear(this.funcs, h('h3', { class: 'godev-card__title' }, 'Funciones de prueba'), errorState((e as Error).message, () => void this.discover()));
    } finally { job.stop('fin'); }
  }

  private async run(runPat: string, benchPat: string): Promise<void> {
    if (this.job?.running) this.job.stop('reemplazado por otra ejecución');
    const dir = this.dir.value.trim();
    this.consoleEl.textContent = '';
    clear(this.results, loadingState('Ejecutando…'));
    this.stopBtn.disabled = false;
    const t0 = performance.now();
    let parser: TestParser;
    try {
      const prog = await runnerProgram(this.ctx, dir);
      parser = new TestParser(new Set(Object.keys(prog.files).filter(f => dirOf(f) === dir).map(f => PathExt.basename(f))));
      const job = new RunnerJob({ output: (_fd, text) => { this.consoleEl.append(text); this.consoleEl.scrollTop = this.consoleEl.scrollHeight; parser.push(text); } });
      this.job = job;
      await job.start('test', { ...prog, run: runPat, bench: benchPat, benchtime: benchPat ? this.benchtime.value : '' });
      await job.done.catch(() => undefined);
      const report = parser.end();
      const ms = performance.now() - t0;
      this.renderReport(report, ms, runPat);
      const what = benchPat ? `benchmarks ${benchPat}` : runPat ? `prueba ${runPat}` : 'todas';
      writeHistory([{ at: Date.now(), dir: dir || '.', what, passed: report.passed, failed: report.failed, skipped: report.skipped, ms, ok: report.final !== 'FAIL' && !report.failed }, ...readHistory()]);
      this.renderHistory();
    } catch (e) {
      const msg = (e as Error).message;
      clear(this.results, errorState(msg));
      if (!/detenido/.test(msg)) logDiagnostic('Go Test Lab', msg, e);
      this.setStatus(/detenido/.test(msg) ? 'detenido' : 'error', 'error');
    } finally {
      this.stopBtn.disabled = true;
      this.job = null;
    }
  }

  private renderReport(r: Report, ms: number, runPat: string): void {
    const head = h('div', { class: 'godev-summary' },
      badge(plural(r.passed, 'aprobada'), r.passed ? 'ok' : 'muted'), badge(plural(r.failed, 'fallida'), r.failed ? 'error' : 'muted'), badge(plural(r.skipped, 'omitida'), r.skipped ? 'warn' : 'muted'),
      h('span', { class: 'godev-muted' }, fmtMs(ms)));
    const tree = r.tests.length ? h('ul', { class: 'godev-tree' }, ...r.tests.map(t => this.testNode(t))) : null;
    const benches = r.benches.length ? h('table', { class: 'godev-table' },
      h('thead', null, h('tr', null, h('th', null, 'Benchmark'), h('th', null, 'Iteraciones'), h('th', null, 'ns/op'), h('th', null, 'Otros'))),
      h('tbody', null, ...r.benches.map(b => h('tr', null, h('td', null, h('code', null, b.name)), h('td', null, String(b.n)), h('td', null, String(b.nsPerOp)), h('td', null, b.extra))))) : null;
    const none = !tree && !benches ? emptyState(r.noTests ? 'Ninguna prueba coincide' : 'Sin resultados', runPat ? `El filtro ${runPat} no seleccionó ninguna prueba.` : 'La ejecución no produjo resultados; revisa la consola.') : null;
    clear(this.results, h('h3', { class: 'godev-card__title' }, 'Resultados'), head, tree, benches, none);
    this.setStatus(r.failed ? plural(r.failed, 'fallida') : r.final === 'PASS' ? 'todo correcto' : 'terminado', r.failed ? 'error' : 'ok');
  }

  private testNode(t: TestNode): HTMLElement {
    const tone = t.status === 'pass' ? 'ok' : t.status === 'fail' ? 'error' : t.status === 'skip' ? 'warn' : 'muted';
    const label = { pass: 'PASS', fail: 'FAIL', skip: 'SKIP', run: '…' }[t.status];
    const short = t.name.includes('/') ? t.name.slice(t.name.lastIndexOf('/') + 1) : t.name;
    return h('li', { class: `godev-tree__item godev-tree__item--${t.status}` },
      h('div', { class: 'godev-row' }, badge(label, tone), h('code', null, short), t.seconds !== undefined ? h('span', { class: 'godev-muted' }, `${t.seconds.toFixed(2)} s`) : null,
        button('Repetir', () => void this.run(runPattern(t.name), ''), { kind: 'ghost', title: 'Ejecuta solo ' + t.name })),
      t.output.length ? h('pre', { class: 'godev-output' }, t.output.join('\n')) : null,
      t.children.length ? h('ul', { class: 'godev-tree' }, ...t.children.map(c => this.testNode(c))) : null);
  }

  private renderHistory(): void {
    const items = readHistory();
    clear(this.history, h('h3', { class: 'godev-card__title' }, 'Historial'));
    if (!items.length) { this.history.append(h('p', { class: 'godev-muted' }, 'Las ejecuciones aparecerán aquí (solo en este navegador).')); return; }
    this.history.append(h('ul', { class: 'godev-list godev-list--dense' }, ...items.map(i => h('li', { class: 'godev-row' },
      badge(i.ok ? 'OK' : 'FAIL', i.ok ? 'ok' : 'error'), h('span', null, `${i.dir} · ${i.what}`),
      h('span', { class: 'godev-muted' }, `${i.passed}✓ ${i.failed}✗ ${i.skipped}↷ · ${fmtMs(i.ms)} · ${new Date(i.at).toLocaleString()}`)))),
      button('Borrar historial', () => { writeHistory([]); this.renderHistory(); }, { kind: 'ghost' }));
  }
}
