// Go File Creator: creates Go files, packages, modules (go mod init) and whole projects from the dialog, validated by the engine
// (identifiers, package names, module paths, safe folders), never overwriting a file without asking, then opens the new file.
// GoLand references: editing/tip004 (templates), editing/tip005 (types), modules/tip001 (go.mod), completion/tip005 (templates).
import { notifyError, notifySuccess } from '../../shared/notifications';
import { confirm, field, form, h, input, select } from '../../shared/ui';
import type { CreateResult, Kind } from '../../shared/types';
import { ensureDir, exists, dirOf, type ToolContext } from '../../shared/workspace';

const NEEDS: Record<string, { name?: boolean; pkg?: boolean; symbol?: string; module?: boolean }> = {
  main: { name: true }, file: { name: true, pkg: true }, struct: { name: true, pkg: true, symbol: 'Nombre del tipo' },
  interface: { name: true, pkg: true, symbol: 'Nombre de la interfaz' }, func: { name: true, pkg: true, symbol: 'Nombre de la función' },
  test: { name: true, pkg: true, symbol: 'Función a probar' }, bench: { name: true, pkg: true, symbol: 'Función a medir' },
  template: { name: true }, module: { module: true }, project: { name: true, pkg: true, module: true },
};

export async function openFileCreator(ctx: ToolContext, presetKind = 'main'): Promise<void> {
  let kinds: Kind[];
  try { kinds = await ctx.analysis.call<Kind[]>('create.kinds'); } catch (e) { notifyError('Go File Creator', (e as Error).message, e); return; }
  const dir = input(ctx.browser.model.path, { placeholder: '(raíz)' });
  const kind = select(kinds.map(k => [k.ID, k.Label]), presetKind);
  const name = input('main', { placeholder: 'ej. cliente' });
  const pkg = input('main', { placeholder: 'ej. tienda' });
  const symbol = input('', { placeholder: 'ej. Cliente' });
  const mod = input('', { placeholder: 'ej. example.com/mi-app' });
  const symbolField = field('Símbolo', symbol);
  const rows = { name: field('Nombre del archivo o proyecto', name, 'Minúsculas, números, - o _'), pkg: field('Paquete', pkg), symbol: symbolField, module: field('Ruta del módulo', mod, 'La de go.mod: dominio/ruta') };
  const sync = () => {
    const n = NEEDS[kind.value] ?? {};
    rows.name.hidden = !n.name; rows.pkg.hidden = !n.pkg; rows.symbol.hidden = !n.symbol; rows.module.hidden = !n.module;
    (symbolField.querySelector('.godev-field__label') as HTMLElement).textContent = n.symbol ?? 'Símbolo';
    if (kind.value === 'project' && name.value === 'main') name.value = 'mi-app';
    if (kind.value === 'project' && !mod.value) mod.value = 'example.com/' + (name.value || 'mi-app');
    if (kind.value !== 'main' && kind.value !== 'project' && pkg.value === 'main' && kind.value !== 'template') pkg.value = 'main';
  };
  kind.addEventListener('change', sync);
  name.addEventListener('input', () => { if (kind.value === 'project') mod.value = 'example.com/' + name.value; });
  sync();
  const body = h('div', { class: 'godev-form' }, field('Carpeta', dir, 'Dentro del explorador de archivos'), field('Qué crear', kind), rows.name, rows.pkg, rows.symbol, rows.module);
  const values = await form('Go File Creator', body, 'Crear', () => ({ dir: dir.value.trim().replace(/^\/+|\/+$/g, ''), kind: kind.value, name: name.value.trim(), package: pkg.value.trim(), symbol: symbol.value.trim(), module: mod.value.trim() }));
  if (!values) return;
  let res: CreateResult;
  try {
    res = await ctx.analysis.call<CreateResult>('create', values);
  } catch (e) {
    notifyError('Go File Creator', (e as Error).message);
    return openFileCreator(ctx, values.kind);
  }
  const taken: string[] = [];
  for (const f of res.files) if (await exists(ctx, f.path)) taken.push(f.path);
  if (taken.length) {
    const ok = await confirm('Ya existen archivos', h('div', null, h('p', null, 'Estos archivos ya existen y se reemplazarían:'), h('ul', null, ...taken.map(t => h('li', null, h('code', null, t))))), 'Reemplazar', true);
    if (!ok) return;
  }
  try {
    for (const f of res.files) {
      await ensureDir(ctx, dirOf(f.path));
      await ctx.contents.save(f.path, { type: 'file', format: 'text', content: f.content });
    }
  } catch (e) {
    notifyError('Go File Creator', 'no se pudo escribir: ' + (e as Error).message, e);
    return;
  }
  await ctx.app.commands.execute('docmanager:open', { path: res.open, factory: 'Editor' });
  notifySuccess(res.files.length === 1 ? `Creado ${res.open}` : `Creados ${res.files.length} archivos en ${dirOf(res.open) || 'la raíz'}`);
}
