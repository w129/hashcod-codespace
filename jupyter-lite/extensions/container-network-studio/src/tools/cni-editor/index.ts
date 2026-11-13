// CNI Configuration Editor: a JSON editor specialised in CNI network lists. Templates for the plugins of plugins v1.9.0, version
// selector, field-by-field validation (cniSchema.ts) plus the OFFICIAL libcni parser and host-local loader (WebAssembly), errors
// by path, formatting, import (computer or Jupyter files), export, comparison with another configuration and «add to design».
import { ToolPanel } from '../../ui/panel';
import { badge, button, clear, download, field, h, input, pickFile, section, select } from '../../ui/dom';
import type { Studio } from '../../shared/workspace';
import { CNI_VERSIONS, newId } from '../../shared/models';
import { icons } from '../../launcher/registerIcons';
import { validateCniText, type FieldIssue } from '../../core/networkValidator';
import { importConfList } from '../../core/topologyManager';
import { libcniValidate, type LibcniReport } from '../../integrations/cni';
import { PLUGINS, PLUGINS_VERSION } from '../../core/cniSchema';
import { notify } from '../../shared/notifications';
import { TEMPLATES } from '../../core/templates';
import { safeName } from '../../integrations/jupyterlab';

/** Differences between two JSON values, by path. */
export function jsonDiff(a: unknown, b: unknown, path = '$'): { path: string; before: unknown; after: unknown }[] {
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  const obj = (x: unknown) => x !== null && typeof x === 'object';
  if (!obj(a) || !obj(b) || Array.isArray(a) !== Array.isArray(b)) return [{ path, before: a, after: b }];
  const keys = new Set([...Object.keys(a as object), ...Object.keys(b as object)]);
  return [...keys].flatMap(k => jsonDiff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], Array.isArray(a) ? `${path}[${k}]` : `${path}.${k}`));
}

export class CniEditorPanel extends ToolPanel {
  private text = TEMPLATES['bridge-portmap'].text;
  private other = '';
  private report: HTMLElement | null = null;
  private editor: HTMLTextAreaElement | null = null;
  private timer: number | null = null;
  /** Last answer of the official library (read by tests and by «Exportar»). */
  lib: LibcniReport | null = null;
  constructor(studio: Studio) { super(studio, 'cns-cni-editor', 'CNI Configuration Editor', `Crear, validar, importar, comparar y exportar configuraciones CNI (${PLUGINS_VERSION})`, icons.cniEditor); }
  protected refresh(): void { /* independent of the design: keeps the user's text */ }

  setText(text: string): void { this.text = text; if (this.editor) this.editor.value = text; this.validate(); }

  render(): void {
    const version = (() => { try { return String(JSON.parse(this.text).cniVersion ?? ''); } catch { return ''; } })();
    this.editor = h('textarea', { class: 'cns-code', spellcheck: false, 'aria-label': 'Configuración CNI (JSON)', 'data-testid': 'cns-cni-text', rows: 24, on: { input: e => { this.text = (e.target as HTMLTextAreaElement).value; this.schedule(); } } });
    this.editor.value = this.text;
    this.report = h('div', { class: 'cns-report', 'data-testid': 'cns-cni-report', role: 'status' });
    const cmp = h('div', { 'data-testid': 'cns-cni-diff' });
    clear(this.body,
      h('div', { class: 'cns-toolbar' },
        select([['', 'Plantilla…'], ...Object.entries(TEMPLATES).map(([k, v]) => [k, v.label] as [string, string])], '', v => { if (v) this.setText(TEMPLATES[v].text); this.rerender(); }, { 'aria-label': 'Plantilla', 'data-testid': 'cns-cni-template' }),
        select(CNI_VERSIONS.map(v => [v, `cniVersion ${v}`]), CNI_VERSIONS.includes(version as never) ? version : '1.0.0', v => this.setVersion(v), { 'aria-label': 'Versión CNI', 'data-testid': 'cns-cni-version' }),
        button('Validar', () => void this.validate(true), 'primary', { 'data-testid': 'cns-cni-validate' }), button('Formatear', () => this.format()),
        button('Importar del equipo…', async () => { const f = await pickFile('.json,.conf,.conflist'); if (f) { this.setText(f.text); notify.ok(`Importado ${f.name}`); } }),
        button('Abrir de Jupyter…', async () => { const p = window.prompt('Ruta del archivo en el explorador:', `${this.studio.settings.current.projectFolder}/cni/`); if (p) try { this.setText(await this.studio.files.read(p)); notify.ok(`Abierto ${p}`); } catch (e) { notify.error((e as Error).message); } }),
        button('Exportar', () => void this.export(), '', { 'data-testid': 'cns-cni-export' }), button('Descargar', () => this.download(), 'ghost'),
        button('Añadir al diseño', () => this.addToDesign(), '', { 'data-testid': 'cns-cni-add' })),
      h('div', { class: 'cns-grid2 cns-grid2--editor' }, h('div', null, this.editor), this.report),
      section('Comparar con otra configuración', h('textarea', { class: 'cns-code cns-code--small', rows: 8, 'aria-label': 'Otra configuración', placeholder: 'Pega aquí la otra configuración CNI', on: { input: e => { this.other = (e.target as HTMLTextAreaElement).value; } } }, this.other),
        h('div', { class: 'cns-row' }, button('Comparar', () => this.compare(cmp), '', { 'data-testid': 'cns-cni-compare' }), button('Cargar archivo…', async () => { const f = await pickFile('.json,.conf,.conflist'); if (f) { this.other = f.text; this.rerender(); } }, 'ghost')), cmp),
      section('Plugins conocidos', h('dl', { class: 'cns-plugins' }, ...Object.values(PLUGINS).flatMap(p => [h('dt', null, h('code', null, p.type), ' ', badge(p.role === 'chained' ? 'encadenado' : 'interfaz', p.role === 'chained' ? 'info' : 'muted')), h('dd', null, `${p.doc} Campos: ${Object.keys(p.fields).join(', ') || '—'}. Fuente: ${p.source}`)]))));
    void this.validate();
  }

  private schedule(): void { if (this.timer) clearTimeout(this.timer); this.timer = window.setTimeout(() => void this.validate(), 300); }

  private setVersion(v: string): void {
    try { const o = JSON.parse(this.text); o.cniVersion = v; if (Array.isArray(o.plugins)) for (const p of o.plugins) if (p && 'cniVersion' in p) p.cniVersion = v; this.setText(JSON.stringify(o, null, 2) + '\n'); }
    catch { notify.warn('Corrige primero el JSON para cambiar la versión.'); }
  }
  private format(): void { try { this.setText(JSON.stringify(JSON.parse(this.text), null, 2) + '\n'); } catch (e) { notify.error(`No se puede formatear: ${(e as Error).message}`); } }

  async validate(announce = false): Promise<boolean> {
    const v = validateCniText(this.text);
    let lib: LibcniReport | null = null, libErr = '';
    if (v.parsed) try { lib = await libcniValidate(this.text); } catch (e) { libErr = (e as Error).message; }
    this.lib = lib;
    if (!this.report) return v.ok;
    const ok = v.ok && (!lib || lib.valid);
    const item = (i: FieldIssue) => h('li', { class: `is-${i.severity}` }, h('code', null, i.path), ' ', i.message);
    clear(this.report,
      h('div', { class: 'cns-row' }, badge(ok ? 'Configuración válida' : 'Configuración con errores', ok ? 'ok' : 'error'), lib ? badge(lib.valid ? 'libcni: acepta' : 'libcni: rechaza', lib.valid ? 'ok' : 'error', lib.library) : badge(libErr ? 'libcni no disponible' : 'libcni: —', 'muted', libErr)),
      h('h4', { class: 'cns-subtitle' }, 'Validación por campo'),
      h('ul', { class: 'cns-issues' }, ...(v.issues.length ? v.issues.map(item) : [h('li', { class: 'is-ok' }, 'Todos los campos son correctos para los plugins de la lista.')])),
      h('h4', { class: 'cns-subtitle' }, 'Biblioteca oficial (libcni + host-local)'),
      lib ? h('div', null, lib.errors.length ? h('ul', { class: 'cns-issues' }, ...lib.errors.map(e => h('li', { class: 'is-error' }, e))) : h('p', null, `Lista «${lib.name}» · cniVersion ${lib.cniVersion} · ${lib.plugins.length} plugin(s).`),
        ...lib.plugins.filter(p => p.ranges?.length).map(p => h('p', { class: 'cns-muted' }, `${p.type}: rangos canonizados por host-local → `, ...p.ranges!.flat().map(r => h('code', null, `${r.subnet} [${r.rangeStart} – ${r.rangeEnd}] gw ${r.gateway} `)))))
        : h('p', { class: 'cns-muted' }, libErr || 'Corrige el JSON para consultar libcni.'),
      h('p', { class: 'cns-muted' }, 'Válida significa que la configuración se puede leer y cargar; no garantiza que funcione en cualquier runtime o sistema operativo.'));
    if (announce) (ok ? notify.ok : notify.error)(ok ? 'Configuración válida.' : 'La configuración tiene errores.');
    return ok;
  }

  private name(): string { try { return safeName(String(JSON.parse(this.text).name ?? 'red')); } catch { return 'red'; } }
  private async export(): Promise<void> {
    if (!(await this.validate())) return void notify.error('No se exporta una configuración con errores.');
    const p = await this.studio.files.write(`${this.studio.settings.current.projectFolder}/cni/${this.name()}.conflist`, this.text.endsWith('\n') ? this.text : this.text + '\n');
    notify.ok(`Exportado en ${p}`);
  }
  private download(): void { download(`${this.name()}.conflist`, this.text); }
  private addToDesign(): void {
    const r = importConfList(this.text);
    if (!r.ok) return void notify.error(r.errors.join(' · '));
    this.studio.update('cni-editor', t => { if (t.networks.some(n => n.name === r.network.name)) r.network.name += '-2'; t.networks.push(r.network); t.nodes.push({ id: newId('nn'), kind: 'network', networkId: r.network.id, x: 100 + t.networks.length * 60, y: 260 }); });
    notify.ok(`Red ${r.network.name} añadida al diseño${r.dropped.length ? ` (sin modelar: ${r.dropped.join(', ')})` : ''}.`);
  }
  private compare(out: HTMLElement): void {
    let a: unknown, b: unknown;
    try { a = JSON.parse(this.text); b = JSON.parse(this.other); } catch (e) { clear(out, h('p', { class: 'cns-error', role: 'alert' }, `Ambas deben ser JSON válido: ${(e as Error).message}`)); return; }
    const d = jsonDiff(a, b);
    clear(out, d.length ? h('ul', { class: 'cns-diff' }, ...d.map(x => h('li', { class: x.before === undefined ? 'is-added' : x.after === undefined ? 'is-removed' : 'is-changed' }, h('code', null, x.path), ': ', JSON.stringify(x.before) ?? '—', ' → ', JSON.stringify(x.after) ?? '—'))) : h('p', null, 'Las dos configuraciones son idénticas.'));
  }
  dispose(): void { if (this.timer) clearTimeout(this.timer); super.dispose(); }
}
void field; void input;
