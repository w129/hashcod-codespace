// Go Module Manager: go mod init, go.mod and go.sum read with the go command's own parser (golang.org/x/mod), the dependency table
// with version, path, direct/indirect and status, go mod tidy (modules found on proxy.golang.org, versions selected by MVS, every
// checksum verified against sum.golang.org), go mod download (zip hash checked before it is kept in this browser), the requirement
// graph, available versions and retractions. Every change to go.mod / go.sum is shown as a diff and needs confirmation; nothing is
// upgraded on its own. GoLand references: modules/tip001 (modules), tip002 (retract).
import { icons } from '../../launcher/registerIcons';
import { cachedKeys, putModule } from '../../shared/moduleCache';
import { logDiagnostic, notifyError, notifySuccess } from '../../shared/notifications';
import type { ModInfo, Packages, TidyPlan, VersionInfo } from '../../shared/types';
import { ToolPanel, badge, button, clear, confirm, emptyState, errorState, field, h, input, loadingState, plural, select } from '../../shared/ui';
import { activeGoEditor, dirOf, findModule, join, moduleFiles, writeText, type ModuleRoot, type ToolContext } from '../../shared/workspace';

export class ModulePanel extends ToolPanel {
  private where = input('', { placeholder: 'carpeta' });
  private info = h('div', { class: 'godev-card' });
  private table = h('div', { class: 'godev-card' });
  private extra = h('div', { class: 'godev-card' });
  private mod: ModuleRoot | null = null;
  private parsed: ModInfo | null = null;
  private retracted = new Map<string, string>();
  private loadSeq = 0;

  constructor(private ctx: ToolContext) {
    super('godev-modules', 'Go Module Manager', 'Dependencias del módulo: go.mod, go.sum, tidy, descargas verificadas, grafo y versiones. Nada cambia sin tu confirmación.', icons.modules);
    this.toolbar.append(field('Módulo en', this.where), button('Recargar', () => void this.load(), { kind: 'ghost' }),
      button('go mod tidy', () => void this.tidy(), { kind: 'primary', title: 'Calcula las dependencias que usa el código y propone el cambio' }),
      button('go mod download', () => void this.download(), { title: 'Descarga y verifica los módulos para poder ejecutarlos y analizarlos' }),
      button('Grafo', () => void this.graph()), button('Ver go.sum', () => this.showSum()));
    this.body.append(this.info, this.table, this.extra);
    const ed = activeGoEditor(ctx);
    this.where.value = ed ? dirOf(ed.path) : ctx.browser.model.path;
    this.where.addEventListener('change', () => void this.load());
    void this.load();
  }

  protected onAfterShow(): void { void this.load(); }

  async load(): Promise<void> {
    const id = ++this.loadSeq; // a slower, older load must not overwrite a newer one
    clear(this.info, loadingState('Buscando go.mod…'));
    clear(this.table); clear(this.extra);
    try {
      const mod = await findModule(this.ctx, this.where.value.trim());
      if (id !== this.loadSeq) return;
      this.mod = mod;
      if (!mod) { this.renderInit(); return; }
      const parsed = await this.ctx.analysis.call<ModInfo>('mod.parse', { GoMod: mod.goMod, GoSum: mod.goSum });
      if (id !== this.loadSeq) return;
      this.parsed = parsed;
      await this.render();
    } catch (e) {
      if (id === this.loadSeq) clear(this.info, errorState((e as Error).message, () => void this.load()));
    }
  }

  private renderInit(): void {
    const path = input('example.com/' + (this.where.value.split('/').pop() || 'mi-app'));
    clear(this.info, emptyState('Esta carpeta no está en ningún módulo', 'Crea go.mod aquí (go mod init) para gestionar dependencias.',
      h('div', { class: 'godev-row' }, field('Ruta del módulo', path), button('go mod init', () => void this.init(path.value.trim()), { kind: 'primary' }))));
    this.setStatus('sin go.mod');
  }

  private async init(modulePath: string): Promise<void> {
    try {
      const r = await this.ctx.analysis.call<{ goMod: string }>('mod.init', { Module: modulePath });
      const target = join(this.where.value.trim(), 'go.mod');
      if (!(await confirm('go mod init', h('div', null, h('p', null, 'Se creará ', h('code', null, target), ':'), h('pre', { class: 'godev-output' }, r.goMod)), 'Crear'))) return;
      await writeText(this.ctx, target, r.goMod);
      notifySuccess('Módulo creado');
      await this.load();
    } catch (e) { notifyError('Go Module Manager', (e as Error).message); }
  }

  private async render(): Promise<void> {
    const m = this.parsed!, root = this.mod!;
    const cached = new Set(await cachedKeys());
    clear(this.info,
      h('div', { class: 'godev-kv' },
        h('span', null, 'Módulo'), h('code', null, m.module || '—'),
        h('span', null, 'Versión de Go'), h('code', null, m.go || '—'),
        h('span', null, 'Archivo'), h('code', null, join(root.root, 'go.mod')),
        h('span', null, 'go.sum'), h('span', null, `${m.sumLines} sumas`)),
      ...(m.problems ?? []).map(p => h('div', { class: 'godev-note godev-note--warn' }, p)),
      m.replaces?.length ? h('div', { class: 'godev-note' }, 'replace: ', m.replaces.join(' · ')) : null,
      m.retracts?.length ? h('div', { class: 'godev-note' }, 'Este módulo retira: ', m.retracts.join(' · ')) : null);
    if (!m.requires.length) {
      clear(this.table, h('h3', { class: 'godev-card__title' }, 'Dependencias'), h('p', { class: 'godev-muted' }, 'No requiere ningún módulo. Importa uno en tu código y pulsa «go mod tidy».'));
    } else {
      clear(this.table, h('h3', { class: 'godev-card__title' }, `Dependencias (${m.requires.length})`), h('div', { class: 'godev-grid-wrap' }, h('table', { class: 'godev-table' },
        h('thead', null, h('tr', null, ...['Módulo', 'Versión', 'Tipo', 'Estado', 'En este navegador', ''].map(t => h('th', null, t)))),
        h('tbody', null, ...m.requires.map(r => h('tr', null,
          h('td', null, h('code', null, r.path)), h('td', null, h('code', null, r.version), this.retracted.has(r.path) ? badge('retirada', 'error') : null),
          h('td', null, r.indirect ? 'indirecta' : 'directa'),
          h('td', null, badge(r.status, r.status === 'ok' ? 'ok' : r.status === 'reemplazado' ? 'info' : 'warn')),
          h('td', null, cached.has(`${r.path}@${r.version}`) ? badge('descargado', 'ok') : badge('no', 'muted')),
          h('td', { class: 'godev-actions' }, button('Versiones', () => void this.versions(r.path, r.version), { kind: 'ghost' }), button('Quitar', () => void this.drop(r.path), { kind: 'ghost' }))))))));
    }
    this.setStatus(`${root.module} · ${plural(m.requires.length, 'dependencia')}`, (m.problems ?? []).length ? 'warn' : 'ok');
  }

  private async imports(): Promise<string[]> {
    const files = await moduleFiles(this.ctx, this.mod!.root);
    return this.ctx.analysis.call<string[]>('imports', { files });
  }

  private async tidy(): Promise<void> {
    if (!this.mod) return;
    clear(this.extra, loadingState('Consultando proxy.golang.org y sum.golang.org…'));
    try {
      const plan = await this.ctx.analysis.call<TidyPlan>('mod.tidy', { GoMod: this.mod.goMod, GoSum: this.mod.goSum, Imports: await this.imports() });
      const changed = plan.modDiff || plan.sumDiff;
      clear(this.extra, h('h3', { class: 'godev-card__title' }, 'go mod tidy'),
        plan.added.length ? h('p', null, badge('añadir', 'ok'), ' ', plan.added.join(', ')) : null,
        plan.changed.length ? h('p', null, badge('cambiar', 'warn'), ' ', plan.changed.join(', ')) : null,
        plan.removed.length ? h('p', null, badge('quitar', 'error'), ' ', plan.removed.join(', ')) : null,
        plan.unresolved.length ? h('div', { class: 'godev-note godev-note--warn' }, 'Ningún módulo provee: ', plan.unresolved.join(', ')) : null,
        !changed ? h('p', { class: 'godev-muted' }, 'go.mod y go.sum ya están al día.') : null);
      if (!changed) return;
      const body = h('div', null, h('p', null, `Lista de módulos: ${plan.buildList.join(', ') || '(ninguno)'}`),
        plan.modDiff ? h('pre', { class: 'godev-output' }, plan.modDiff) : null, plan.sumDiff ? h('pre', { class: 'godev-output' }, plan.sumDiff) : null,
        h('p', { class: 'godev-muted' }, 'Todas las sumas vienen verificadas por la base de sumas firmada de Go.'));
      if (!(await confirm('Aplicar go mod tidy', body, 'Escribir go.mod y go.sum'))) return;
      await writeText(this.ctx, join(this.mod.root, 'go.mod'), plan.goMod);
      await writeText(this.ctx, join(this.mod.root, 'go.sum'), plan.goSum);
      notifySuccess('go.mod y go.sum actualizados');
      await this.load();
    } catch (e) {
      clear(this.extra, errorState((e as Error).message));
      logDiagnostic('Go Module Manager', 'tidy: ' + (e as Error).message, e);
    }
  }

  private async download(): Promise<void> {
    if (!this.mod || !this.parsed) return;
    const reqs = this.parsed.requires.filter(r => r.status !== 'reemplazado');
    if (!reqs.length) { clear(this.extra, h('p', { class: 'godev-muted' }, 'No hay módulos que descargar.')); return; }
    const progress = h('ul', { class: 'godev-list' });
    clear(this.extra, h('h3', { class: 'godev-card__title' }, 'go mod download'), progress);
    let ok = 0;
    for (const r of reqs) {
      const li = h('li', { class: 'godev-row' }, h('code', null, `${r.path}@${r.version}`), loadingState('descargando'));
      progress.append(li);
      try {
        const res = await this.ctx.analysis.call<{ packages: Packages; hash: string }>('mod.download', { Path: r.path, Version: r.version });
        await putModule(r.path, r.version, res.packages, res.hash);
        clear(li, h('code', null, `${r.path}@${r.version}`), badge('verificado', 'ok'), h('span', { class: 'godev-muted' }, `${Object.keys(res.packages).length} paquetes · ${res.hash}`));
        ok++;
      } catch (e) {
        clear(li, h('code', null, `${r.path}@${r.version}`), badge('error', 'error'), h('span', null, (e as Error).message));
        logDiagnostic('Go Module Manager', `download ${r.path}@${r.version}: ${(e as Error).message}`);
      }
    }
    this.setStatus(`${ok} de ${reqs.length} módulos descargados y verificados`, ok === reqs.length ? 'ok' : 'warn');
    await this.render();
  }

  private async graph(): Promise<void> {
    if (!this.mod) return;
    clear(this.extra, loadingState('Leyendo el grafo (go.mod de cada dependencia, verificados)…'));
    try {
      const edges = await this.ctx.analysis.call<string[]>('mod.graph', { GoMod: this.mod.goMod });
      const by = new Map<string, string[]>();
      for (const e of edges) { const [a, b] = e.split(' '); (by.get(a) ?? by.set(a, []).get(a)!).push(b); }
      clear(this.extra, h('h3', { class: 'godev-card__title' }, `Grafo de requisitos (${edges.length} aristas)`),
        edges.length ? h('ul', { class: 'godev-tree' }, ...[...by.entries()].map(([a, bs]) => h('li', { class: 'godev-tree__item' }, h('code', null, a), h('ul', { class: 'godev-tree' }, ...bs.map(b => h('li', null, '→ ', h('code', null, b))))))) : h('p', { class: 'godev-muted' }, 'Sin dependencias.'));
    } catch (e) { clear(this.extra, errorState((e as Error).message)); }
  }

  private showSum(): void {
    if (!this.mod) return;
    clear(this.extra, h('h3', { class: 'godev-card__title' }, 'go.sum'), this.mod.goSum ? h('pre', { class: 'godev-output' }, this.mod.goSum) : h('p', { class: 'godev-muted' }, 'No hay go.sum todavía: se crea con go mod tidy.'));
  }

  private async versions(path: string, currentVersion: string): Promise<void> {
    clear(this.extra, loadingState(`Versiones de ${path}…`));
    try {
      const vi = await this.ctx.analysis.call<VersionInfo>('mod.versions', { Path: path, Current: currentVersion });
      if (vi.currentRetracted) this.retracted.set(path, vi.currentRetracted); else this.retracted.delete(path);
      const sel = select([...vi.versions.map(v => [v, v + (v === vi.latest ? ' (última)' : '')] as [string, string]), ...vi.retracted.map(v => [v, v + ' (retirada)'] as [string, string])], currentVersion);
      clear(this.extra, h('h3', { class: 'godev-card__title' }, path),
        vi.currentRetracted ? h('div', { class: 'godev-note godev-note--error' }, `La versión en uso (${currentVersion}) fue retirada por sus autores: ${vi.currentRetracted}`) : null,
        h('p', null, `En uso: `, h('code', null, currentVersion), ` · última: `, h('code', null, vi.latest), ` · ${vi.versions.length} versiones, ${vi.retracted.length} retiradas`),
        h('div', { class: 'godev-row' }, field('Cambiar a', sel), button('Ver cambio', () => void this.setVersion(path, sel.value), { kind: 'primary' })));
      await this.render();
    } catch (e) { clear(this.extra, errorState((e as Error).message)); }
  }

  private async setVersion(path: string, version: string): Promise<void> {
    if (!this.mod) return;
    try {
      const r = await this.ctx.analysis.call<{ goMod: string; diff: string }>('mod.require', { GoMod: this.mod.goMod, Path: path, Version: version });
      if (!r.diff) { notifySuccess('Ya está en esa versión'); return; }
      if (!(await confirm(`${path} → ${version}`, h('div', null, h('pre', { class: 'godev-output' }, r.diff), h('p', { class: 'godev-muted' }, 'Después ejecuta go mod tidy para actualizar go.sum y las dependencias indirectas.')), 'Escribir go.mod'))) return;
      await writeText(this.ctx, join(this.mod.root, 'go.mod'), r.goMod);
      await this.load();
    } catch (e) { notifyError('Go Module Manager', (e as Error).message); }
  }

  private async drop(path: string): Promise<void> {
    if (!this.mod) return;
    try {
      const r = await this.ctx.analysis.call<{ goMod: string; diff: string }>('mod.require', { GoMod: this.mod.goMod, Path: path, Drop: true });
      if (!(await confirm(`Quitar ${path}`, h('pre', { class: 'godev-output' }, r.diff), 'Quitar', true))) return;
      await writeText(this.ctx, join(this.mod.root, 'go.mod'), r.goMod);
      await this.load();
    } catch (e) { notifyError('Go Module Manager', (e as Error).message); }
  }
}

