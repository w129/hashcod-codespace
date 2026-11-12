// Code Inspector: parse/type errors (go/types, as gopls reports them), the `go vet` analyzers and gofmt, for the package of the
// active Go file. Runs in the engine's worker — typing never waits for it — after each pause in typing (settings) or on demand.
// Findings show file, line, column, severity and analyzer; a click goes to the spot; safe fixes are previewed before applying.
// GoLand references: inspections/tip001 (duplicate tags → structtag), tip002 (conversions → stringintconv), tip003 (context
// cancellation → lostcancel), tip004 (format functions → printf).
import { Debouncer } from '@lumino/polling';
import { icons } from '../../launcher/registerIcons';
import { current } from '../../shared/settings';
import { notifyError, notifySuccess } from '../../shared/notifications';
import type { Change, Finding, Fix, InspectResult } from '../../shared/types';
import { ToolPanel, badge, button, clear, confirm, diffView, emptyState, errorState, fmtMs, h, loadingState } from '../../shared/ui';
import { activeGoEditor, noGoMessage, analysisRequest, readText, reveal, writeText, type ToolContext } from '../../shared/workspace';

const TONE = { error: 'error', warning: 'warn', info: 'info' } as const;
const LABEL = { error: 'Error', warning: 'Aviso', info: 'Formato' } as const;
const PLURAL = { error: 'Errores', warning: 'Avisos', info: 'Formato' } as const;

export class InspectorPanel extends ToolPanel {
  private list = h('div', { class: 'godev-findings' });
  private summary = h('div', { class: 'godev-summary' });
  private notes = h('div', { class: 'godev-notes' });
  private filter = new Set<string>(['error', 'warning', 'info']);
  private last: InspectResult | null = null;
  private target = '';
  private auto = new Debouncer(() => this.run(false), current.inspectDelay);
  private watched: unknown = null;
  private seq = 0;

  constructor(private ctx: ToolContext, private openModules: () => void) {
    super('godev-inspector', 'Code Inspector', 'Errores del compilador, analizadores de go vet y gofmt sobre el paquete del archivo activo. Se actualiza al dejar de escribir.', icons.inspector);
    const toggles = (['error', 'warning', 'info'] as const).map(sev => {
      const b = h('button', { class: 'godev-chip is-on', type: 'button', 'aria-pressed': 'true' }, PLURAL[sev]);
      b.addEventListener('click', () => {
        this.filter.has(sev) ? this.filter.delete(sev) : this.filter.add(sev);
        b.classList.toggle('is-on', this.filter.has(sev));
        b.setAttribute('aria-pressed', String(this.filter.has(sev)));
        this.render();
      });
      return b;
    });
    this.toolbar.append(button('Analizar ahora', () => void this.run(true), { kind: 'primary' }), h('span', { class: 'godev-toolbar__sep' }), ...toggles);
    this.body.append(this.summary, this.list, this.notes);
    ctx.editors.currentChanged.connect(() => this.track());
    this.track();
  }

  private track(): void {
    const ed = activeGoEditor(this.ctx);
    if (ed && ed.editor !== this.watched) {
      this.watched = ed.editor;
      ed.editor.model.sharedModel.changed.connect(() => { if (current.inspectOnType && this.isVisible) void this.auto.invoke(); });
    }
    if (this.isVisible) void this.run(false);
  }

  protected onAfterShow(): void { void this.run(false); }
  protected onAfterAttach(): void { void this.run(false); }

  async run(manual: boolean): Promise<void> {
    const ed = activeGoEditor(this.ctx);
    if (!ed) {
      clear(this.list, emptyState('Necesitas un archivo Go', noGoMessage(this.ctx), button('Crear un archivo Go', () => void this.ctx.app.commands.execute('godev:file-creator'), { kind: 'primary' })));
      clear(this.summary); clear(this.notes);
      this.setStatus('sin archivo Go');
      return;
    }
    const id = ++this.seq;
    this.target = ed.path;
    if (!this.last || manual) clear(this.list, loadingState(this.ctx.analysis.started ? 'Analizando…' : 'Cargando el motor de Go (una sola vez)…'));
    const t0 = performance.now();
    try {
      const req = await analysisRequest(this.ctx, ed.path);
      const res = await this.ctx.analysis.call<InspectResult>('diagnostics', req);
      res.findings ??= [];
      res.ran ??= [];
      if (id !== this.seq) return;
      this.last = res;
      this.render();
      this.setStatus(`${ed.path} · ${res.ran.length} analizadores · ${fmtMs(performance.now() - t0)}`, res.findings.some(f => f.severity === 'error') ? 'error' : 'ok');
    } catch (e) {
      if (id !== this.seq) return;
      clear(this.list, errorState((e as Error).message, () => void this.run(true)));
      this.setStatus('error del motor', 'error');
    }
  }

  private render(): void {
    const r = this.last;
    if (!r) return;
    const count = (s: string) => r.findings.filter(f => f.severity === s).length;
    clear(this.summary, badge(`${count('error')} errores`, count('error') ? 'error' : 'ok'), badge(`${count('warning')} avisos`, count('warning') ? 'warn' : 'ok'), badge(`${count('info')} de formato`, count('info') ? 'info' : 'ok'));
    const shown = r.findings.filter(f => this.filter.has(f.severity));
    if (!r.findings.length) clear(this.list, emptyState('Sin problemas', 'El compilador, go vet y gofmt no encuentran nada en este paquete.'));
    else if (!shown.length) clear(this.list, emptyState('Nada con estos filtros', 'Activa otro tipo de hallazgo arriba.'));
    else clear(this.list, ...shown.map(f => this.row(f)));
    const notes: (HTMLElement | null)[] = [];
    if (r.missing?.length) notes.push(h('div', { class: 'godev-note godev-note--warn' }, h('strong', null, 'Módulos sin descargar: '), r.missing.join(', '), ' ', button('Abrir Go Module Manager', this.openModules, { kind: 'ghost' })));
    if (r.skipped?.length) notes.push(h('div', { class: 'godev-note' }, `Con errores de compilación, go vet no ejecuta ${r.skipped.length} analizadores (${r.skipped.join(', ')}). Corrige los errores para verlos.`));
    for (const n of r.notes ?? []) notes.push(h('div', { class: 'godev-note godev-note--warn' }, n));
    notes.push(h('div', { class: 'godev-note godev-muted' }, 'staticcheck: no disponible en el navegador (es un programa aparte que necesita el sistema de archivos y la caché de compilación de Go).'));
    clear(this.notes, ...notes);
  }

  private row(f: Finding): HTMLElement {
    const loc = `${f.file}:${f.line}:${f.col}`;
    return h('div', { class: `godev-finding godev-finding--${f.severity}` },
      badge(LABEL[f.severity], TONE[f.severity]),
      h('div', { class: 'godev-finding__main' },
        h('button', { class: 'godev-linkbtn godev-finding__msg', type: 'button', title: 'Ir a ' + loc, on: { click: () => void reveal(this.ctx, f.file, f.line, f.col) } }, f.message),
        h('div', { class: 'godev-finding__meta' }, h('code', null, loc), ' · ', f.source, f.url ? [' · ', h('a', { href: f.url, target: '_blank', rel: 'noopener noreferrer', class: 'godev-link' }, 'documentación')] : null)),
      h('div', { class: 'godev-finding__actions' }, ...(f.fixes ?? []).map(fx => button(fx.title, () => void this.applyFix(fx), { kind: 'ghost', title: 'Ver el cambio antes de aplicarlo' }))));
  }

  private async applyFix(fix: Fix): Promise<void> {
    const files: Record<string, string> = {};
    for (const e of fix.edits) files[e.file] ??= await readText(this.ctx, e.file);
    let changes: Change[];
    try { changes = await this.ctx.analysis.call<Change[]>('applyEdits', { files, edits: fix.edits }); } catch (e) { notifyError('Code Inspector', (e as Error).message, e); return; }
    if (!(await confirm(fix.title, diffView(changes), 'Aplicar'))) return;
    for (const c of changes) {
      if ((await readText(this.ctx, c.file)) !== c.before) { notifyError('Code Inspector', `${c.file} cambió mientras tanto; vuelve a analizar`); return; }
    }
    for (const c of changes) await writeText(this.ctx, c.file, c.after);
    notifySuccess('Corrección aplicada');
    void this.run(true);
  }

  get file(): string { return this.target; }
}
