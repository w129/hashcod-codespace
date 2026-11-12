// Go Debugger: debugs a «package main» program in the browser with the Yaegi interpreter's debugger: breakpoints (click a line
// number), start, continue, pause, step into / over / out, stop; call stack, variables (expandable), watch expressions (variable
// paths), goroutines and the program's output. Delve and the Debug Adapter Protocol need an operating system to attach to, so
// they are not used; nothing listens on the network — the session lives inside one Web Worker and ends with it.
// GoLand references: run-test-debug/tip001 (breakpoints), tip003 (labels — not available in the interpreter), tip005 (inspect
// while running), tip006 (goroutines), tip008 (watches).
import { PathExt } from '@jupyterlab/coreutils';
import { icons } from '../../launcher/registerIcons';
import { RunnerJob } from '../../shared/apiClient';
import { logDiagnostic, notifyError } from '../../shared/notifications';
import type { DebugBreakpoint, DebugEvent, DebugFrame, DebugVar } from '../../shared/types';
import { ToolPanel, badge, button, clear, emptyState, field, h, input } from '../../shared/ui';
import { activeGoEditor, dirOf, readText, reveal, runnerProgram, type ToolContext } from '../../shared/workspace';

const WATCH_KEY = 'godev.debugger.watches';

export class DebuggerPanel extends ToolPanel {
  private dir = input('', { placeholder: 'carpeta del programa' });
  private entry = h('input', { type: 'checkbox' }) as HTMLInputElement;
  private source = h('div', { class: 'godev-source', role: 'grid', 'aria-label': 'Código fuente con puntos de interrupción' });
  private fileSel = h('select', { class: 'godev-input' }) as HTMLSelectElement;
  private stackEl = h('div', { class: 'godev-card' });
  private varsEl = h('div', { class: 'godev-card' });
  private watchEl = h('div', { class: 'godev-card' });
  private gorEl = h('div', { class: 'godev-card' });
  private out = h('pre', { class: 'godev-console' });
  private btns: Record<string, HTMLButtonElement> = {};
  private breakpoints = new Map<string, Set<number>>();
  private verified = new Map<string, Map<number, boolean>>();
  private job: RunnerJob | null = null;
  private stop: DebugEvent | null = null;
  private frame = 0;
  private shownFile = '';
  private watches: string[] = (() => { try { return JSON.parse(localStorage.getItem(WATCH_KEY) || '[]'); } catch { return []; } })();

  constructor(private ctx: ToolContext) {
    super('godev-debugger', 'Go Debugger', 'Depura programas «package main» en el navegador con el depurador del intérprete Yaegi: puntos de interrupción, paso a paso, pila, variables y goroutines.', icons.debugger);
    const b = (id: string, label: string, fn: () => void, kind?: 'primary' | 'danger' | 'ghost', title?: string) => (this.btns[id] = button(label, fn, { kind, title }));
    this.toolbar.append(
      field('Programa', this.dir),
      h('label', { class: 'godev-check' }, this.entry, 'Detener al entrar'),
      b('start', 'Iniciar', () => void this.start(), 'primary'),
      b('continue', 'Continuar', () => void this.cmd('continue')),
      b('pause', 'Pausar', () => void this.pause()),
      b('into', 'Entrar', () => void this.cmd('step', 'into'), undefined, 'Paso a paso entrando en las llamadas'),
      b('over', 'Saltar', () => void this.cmd('step', 'over'), undefined, 'Paso a paso sobre la línea'),
      b('out', 'Salir', () => void this.cmd('step', 'out'), undefined, 'Hasta salir de la función'),
      b('stop', 'Detener', () => this.end('detenido por el usuario'), 'danger'),
    );
    this.fileSel.addEventListener('change', () => void this.showFile(this.fileSel.value));
    this.body.append(h('div', { class: 'godev-split' },
      h('div', null, h('div', { class: 'godev-card' }, h('div', { class: 'godev-row' }, h('h3', { class: 'godev-card__title' }, 'Código'), this.fileSel), h('p', { class: 'godev-muted' }, 'Pulsa el número de una línea para poner o quitar un punto de interrupción.'), this.source),
        h('div', { class: 'godev-card' }, h('h3', { class: 'godev-card__title' }, 'Salida del programa'), this.out)),
      h('div', null, this.stackEl, this.varsEl, this.watchEl, this.gorEl)));
    this.state('idle');
    const ed = activeGoEditor(ctx);
    this.dir.value = ed ? dirOf(ed.path) : ctx.browser.model.path;
    void this.loadFiles(ed?.path);
    this.dir.addEventListener('change', () => void this.loadFiles());
  }

  private state(s: 'idle' | 'running' | 'stopped'): void {
    const on = (ids: string[]) => Object.entries(this.btns).forEach(([k, el]) => (el.disabled = !ids.includes(k)));
    if (s === 'idle') on(['start']);
    if (s === 'running') on(['pause', 'stop']);
    if (s === 'stopped') on(['continue', 'into', 'over', 'out', 'stop']);
    if (s !== 'stopped') this.renderSide();
  }

  private async loadFiles(prefer?: string): Promise<void> {
    const dir = this.dir.value.trim();
    let names: string[] = [];
    try {
      const m = await this.ctx.contents.get(dir, { content: true });
      names = ((m.content as { path: string; type: string }[]) ?? []).filter(i => i.type === 'file' && i.path.endsWith('.go') && !i.path.endsWith('_test.go')).map(i => i.path).sort();
    } catch { /* not a folder */ }
    clear(this.fileSel, ...names.map(n => h('option', { value: n }, PathExt.basename(n))));
    if (!names.length) { clear(this.source, emptyState('Sin archivos Go', 'Elige la carpeta de un programa «package main».')); return; }
    const pick = prefer && names.includes(prefer) ? prefer : names.find(n => n.endsWith('main.go')) ?? names[0];
    this.fileSel.value = pick;
    await this.showFile(pick);
  }

  private async showFile(file: string, current?: number): Promise<void> {
    this.shownFile = file;
    if (this.fileSel.value !== file) {
      if (![...this.fileSel.options].some(o => o.value === file)) this.fileSel.append(h('option', { value: file }, PathExt.basename(file)));
      this.fileSel.value = file;
    }
    const text = await readText(this.ctx, file);
    const bps = this.breakpoints.get(file) ?? new Set<number>();
    const ver = this.verified.get(file);
    clear(this.source, ...text.split('\n').map((line, i) => {
      const n = i + 1;
      const cls = ['godev-source__line', bps.has(n) ? 'has-bp' : '', bps.has(n) && ver?.get(n) === false ? 'bp-invalid' : '', current === n ? 'is-current' : ''].filter(Boolean).join(' ');
      return h('div', { class: cls, role: 'row' },
        h('button', { class: 'godev-source__gutter', type: 'button', title: bps.has(n) ? 'Quitar punto de interrupción' : 'Poner punto de interrupción', 'aria-pressed': String(bps.has(n)), on: { click: () => void this.toggle(file, n) } }, String(n)),
        h('code', { class: 'godev-source__code' }, line || ' '));
    }));
    if (current) this.source.querySelector('.is-current')?.scrollIntoView({ block: 'center' });
  }

  private async toggle(file: string, line: number): Promise<void> {
    const set = this.breakpoints.get(file) ?? new Set<number>();
    set.has(line) ? set.delete(line) : set.add(line);
    this.breakpoints.set(file, set);
    if (this.job?.running) {
      try { this.record(await this.job.dbg<DebugBreakpoint[]>({ op: 'breakpoints', file, lines: [...set] }), file); } catch (e) { notifyError('Go Debugger', (e as Error).message); }
    }
    await this.showFile(file, this.stop?.file === file ? this.stop.line : undefined);
  }

  private record(bps: DebugBreakpoint[], onlyFile?: string): void {
    if (onlyFile) this.verified.set(onlyFile, new Map());
    for (const b of bps ?? []) {
      const m = this.verified.get(b.file) ?? new Map<number, boolean>();
      m.set(b.line, b.valid);
      this.verified.set(b.file, m);
    }
  }

  private async start(): Promise<void> {
    this.end();
    this.out.textContent = '';
    this.verified.clear();
    const bps: Record<string, number[]> = {};
    this.breakpoints.forEach((s, f) => { if (s.size) bps[f] = [...s]; });
    const job = new RunnerJob({
      output: (_fd, text) => { this.out.append(text); this.out.scrollTop = this.out.scrollHeight; },
      event: ev => void this.onEvent(ev as DebugEvent),
    });
    this.job = job;
    this.state('running');
    this.setStatus('arrancando…');
    try {
      const prog = await runnerProgram(this.ctx, this.dir.value.trim());
      const set = (await job.start('debug', { ...prog, breakpoints: bps, stopOnEntry: this.entry.checked })) as DebugBreakpoint[];
      this.record(set);
      const bad = (set ?? []).filter(b => !b.valid);
      // the program may already have stopped at a breakpoint while this call returned: never overwrite that state
      if (!this.stop) {
        this.setStatus(bad.length ? `en marcha · ${bad.length} puntos en líneas sin código no se activaron` : 'en marcha', bad.length ? 'warn' : 'ok');
        void this.showFile(this.shownFile);
      } else if (bad.length) this.setStatus(`${this.status.textContent} · ${bad.length} puntos en líneas sin código no se activaron`, 'warn');
      job.done.then(() => this.finished(), e => this.finished((e as Error).message));
    } catch (e) {
      const msg = (e as Error).message;
      this.out.append(msg + '\n');
      logDiagnostic('Go Debugger', msg, e);
      this.end();
      this.setStatus('no arrancó: ' + msg, 'error');
    }
  }

  private finished(err?: string): void {
    if (this.job) this.job = null;
    this.stop = null;
    this.state('idle');
    if (err && !/detenido/.test(err)) this.setStatus('terminado con error: ' + err, 'error');
    void this.showFile(this.shownFile);
  }

  private async onEvent(ev: DebugEvent): Promise<void> {
    if (ev.reason.startsWith('goroutine')) { if (this.stop) void this.renderGoroutines(); return; }
    if (ev.reason === 'terminated') {
      if (ev.error) this.out.append(`\n${ev.error}\n`);
      this.setStatus(ev.error ? 'el programa terminó con error' : 'el programa terminó', ev.error ? 'error' : 'ok');
      this.end();
      return;
    }
    this.stop = ev;
    this.frame = 0;
    this.state('stopped');
    const why = { breakpoint: 'punto de interrupción', step: 'paso', pause: 'pausa', entry: 'entrada' }[ev.reason] ?? ev.reason;
    this.setStatus(`detenido (${why}) en ${ev.file ?? '?'}:${ev.line ?? '?'} · goroutine ${ev.goroutine}`, 'warn');
    if (ev.file) await this.showFile(ev.file, ev.line);
    await this.renderSide();
  }

  private async cmd(op: string, kind?: string): Promise<void> {
    if (!this.job || !this.stop) return;
    const g = this.stop.goroutine;
    this.stop = null;
    this.state('running');
    try { await this.job.dbg({ op, g, kind }); } catch (e) { notifyError('Go Debugger', (e as Error).message, e); }
  }

  private async pause(): Promise<void> {
    if (!this.job) return;
    try {
      const gs = await this.job.dbg<Array<{ id: number }>>({ op: 'goroutines' });
      for (const g of gs) await this.job.dbg({ op: 'pause', g: g.id });
    } catch (e) { notifyError('Go Debugger', (e as Error).message); }
  }

  private end(reason?: string): void {
    if (this.job?.running) this.job.stop(reason);
    this.job = null;
    this.stop = null;
    this.state('idle');
  }

  private async renderSide(): Promise<void> {
    if (!this.stop || !this.job) {
      clear(this.stackEl, h('h3', { class: 'godev-card__title' }, 'Pila de llamadas'), h('p', { class: 'godev-muted' }, 'Se muestra al detenerse.'));
      clear(this.varsEl, h('h3', { class: 'godev-card__title' }, 'Variables'), h('p', { class: 'godev-muted' }, '—'));
      this.renderWatches();
      clear(this.gorEl, h('h3', { class: 'godev-card__title' }, 'Goroutines'), h('p', { class: 'godev-muted' }, '—'));
      return;
    }
    const g = this.stop.goroutine;
    try {
      const frames = await this.job.dbg<DebugFrame[]>({ op: 'stack', g });
      clear(this.stackEl, h('h3', { class: 'godev-card__title' }, 'Pila de llamadas'), h('ol', { class: 'godev-list' }, ...frames.map(f => h('li', { class: f.index === this.frame ? 'is-selected' : '' },
        h('button', { class: 'godev-linkbtn', type: 'button', on: { click: () => { this.frame = f.index; void this.renderSide(); if (f.file) void this.showFile(f.file, f.line); } } }, h('code', null, f.name || '(función)'), ' ', h('span', { class: 'godev-muted' }, `${f.file ? PathExt.basename(f.file) : '?'}:${f.line}`))))));
      const vars = await this.job.dbg<DebugVar[]>({ op: 'variables', g, frame: this.frame });
      clear(this.varsEl, h('h3', { class: 'godev-card__title' }, 'Variables'), vars.length ? h('ul', { class: 'godev-tree' }, ...vars.map(v => this.varNode(v))) : h('p', { class: 'godev-muted' }, 'Sin variables en este marco.'));
      await this.renderWatches();
      await this.renderGoroutines();
    } catch (e) {
      clear(this.stackEl, h('p', { class: 'godev-muted' }, (e as Error).message));
    }
  }

  private varNode(v: DebugVar): HTMLElement {
    const kids = h('ul', { class: 'godev-tree' });
    const li = h('li', { class: 'godev-tree__item' }, h('div', { class: 'godev-row' },
      v.children ? h('button', { class: 'godev-twisty', type: 'button', 'aria-expanded': 'false', on: { click: e => void this.expand(e.currentTarget as HTMLButtonElement, v, kids) } }, '▸') : h('span', { class: 'godev-twisty' }),
      h('code', null, v.name), h('span', { class: 'godev-muted' }, v.type), h('code', { class: 'godev-value' }, v.value)), kids);
    return li;
  }

  private async expand(btn: HTMLButtonElement, v: DebugVar, kids: HTMLElement): Promise<void> {
    if (btn.getAttribute('aria-expanded') === 'true') { btn.setAttribute('aria-expanded', 'false'); btn.textContent = '▸'; clear(kids); return; }
    if (!this.job || !this.stop) return;
    const children = await this.job.dbg<DebugVar[]>({ op: 'variables', g: this.stop.goroutine, frame: this.frame, path: v.path });
    btn.setAttribute('aria-expanded', 'true'); btn.textContent = '▾';
    clear(kids, ...children.map(c => this.varNode(c)));
  }

  private async renderWatches(): Promise<void> {
    const add = input('', { placeholder: 'variable, a.b, lista[0], len(x)' });
    const addIt = () => { const v = add.value.trim(); if (v && !this.watches.includes(v)) { this.watches.push(v); this.saveWatches(); void this.renderWatches(); } };
    add.addEventListener('keydown', e => { if ((e as KeyboardEvent).key === 'Enter') addIt(); });
    const rows: HTMLElement[] = [];
    for (const w of this.watches) {
      let val: HTMLElement = h('span', { class: 'godev-muted' }, '—');
      if (this.job && this.stop) {
        try { const r = await this.job.dbg<DebugVar>({ op: 'watch', g: this.stop.goroutine, frame: this.frame, expr: w }); val = h('code', { class: 'godev-value' }, r.value); }
        catch (e) { val = h('span', { class: 'godev-muted' }, (e as Error).message); }
      }
      rows.push(h('li', { class: 'godev-row' }, h('code', null, w), val, button('Quitar', () => { this.watches = this.watches.filter(x => x !== w); this.saveWatches(); void this.renderWatches(); }, { kind: 'ghost' })));
    }
    clear(this.watchEl, h('h3', { class: 'godev-card__title' }, 'Vigilar'), h('div', { class: 'godev-row' }, add, button('Añadir', addIt, { kind: 'ghost' })), rows.length ? h('ul', { class: 'godev-list' }, ...rows) : null,
      h('p', { class: 'godev-muted' }, 'Rutas de variables (a.b, a[2], m["k"], *p, len(a)); el depurador del intérprete no evalúa expresiones arbitrarias.'));
  }

  private saveWatches(): void { try { localStorage.setItem(WATCH_KEY, JSON.stringify(this.watches)); } catch { /* ignore */ } }

  private async renderGoroutines(): Promise<void> {
    if (!this.job) return;
    try {
      const gs = await this.job.dbg<Array<{ id: number; name: string; stopped: boolean; file?: string; line?: number; func?: string }>>({ op: 'goroutines' });
      clear(this.gorEl, h('h3', { class: 'godev-card__title' }, `Goroutines (${gs.length})`), h('ul', { class: 'godev-list' }, ...gs.map(g => h('li', { class: 'godev-row' },
        badge(g.stopped ? 'detenida' : 'en marcha', g.stopped ? 'warn' : 'ok'), h('span', null, g.name),
        g.file ? h('button', { class: 'godev-linkbtn', type: 'button', on: { click: () => void reveal(this.ctx, g.file!, g.line ?? 1) } }, h('span', { class: 'godev-muted' }, `${g.func ?? ''} ${PathExt.basename(g.file)}:${g.line}`)) : null))));
    } catch { /* session ended */ }
  }

  dispose(): void { this.end(); super.dispose(); }
}
