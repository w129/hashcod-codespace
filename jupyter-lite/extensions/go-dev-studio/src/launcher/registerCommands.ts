// The eight commands of Go Dev Studio. Each opens its tool (a panel in the main area, created on first use and reused) or, for
// Go File Creator, its dialog. Tools load their engines lazily: opening JupyterLab never waits for them.
import { MainAreaWidget } from '@jupyterlab/apputils';
import type { LabIcon } from '@jupyterlab/ui-components';
import type { Widget } from '@lumino/widgets';
import type { ToolContext } from '../shared/workspace';
import { openFileCreator } from '../tools/file-creator';
import { CompletionPanel } from '../tools/completion/panel';
import { InspectorPanel } from '../tools/inspector/panel';
import { RefactorPanel } from '../tools/refactor/panel';
import { TestLabPanel } from '../tools/test-lab/panel';
import { DebuggerPanel } from '../tools/debugger/panel';
import { ModulePanel } from '../tools/module-manager/panel';
import { DatabasePanel } from '../tools/database-explorer/panel';
import { icons } from './registerIcons';

export interface ToolCommand { id: string; label: string; caption: string; icon: LabIcon; }

export const TOOLS: ToolCommand[] = [
  { id: 'godev:file-creator', label: 'Go File Creator', caption: 'Crear archivos, paquetes, módulos y proyectos Go', icon: icons.fileCreator },
  { id: 'godev:completion', label: 'Smart Completion', caption: 'Autocompletado, firmas y plantillas de Go', icon: icons.completion },
  { id: 'godev:inspector', label: 'Code Inspector', caption: 'Errores, go vet y gofmt del paquete activo', icon: icons.inspector },
  { id: 'godev:refactor', label: 'Smart Refactor', caption: 'Renombrar, importaciones, extraer e interfaces', icon: icons.refactor },
  { id: 'godev:test-lab', label: 'Go Test Lab', caption: 'Pruebas, subpruebas y benchmarks', icon: icons.testLab },
  { id: 'godev:debugger', label: 'Go Debugger', caption: 'Puntos de interrupción, paso a paso, variables y goroutines', icon: icons.debugger },
  { id: 'godev:modules', label: 'Go Module Manager', caption: 'go.mod, go.sum, tidy, descargas y versiones', icon: icons.modules },
  { id: 'godev:database', label: 'Database Explorer', caption: 'SQLite y PostgreSQL en el navegador', icon: icons.database },
];

export function registerCommands(ctx: ToolContext): void {
  const open = new Map<string, MainAreaWidget<Widget>>();
  const show = (id: string, make: () => Widget) => {
    let w = open.get(id);
    if (!w || w.isDisposed) {
      const content = make();
      w = new MainAreaWidget({ content });
      w.id = content.id + '-area';
      w.title.label = content.title.label;
      w.title.icon = content.title.icon;
      w.title.closable = true;
      w.addClass('godev-area');
      open.set(id, w);
    }
    if (!w.isAttached) {
      // the first tool opens beside the editor; the others become tabs of that same area, so nothing gets squeezed
      const sibling = [...open.values()].find(o => o !== w && o.isAttached && !o.isDisposed);
      ctx.app.shell.add(w, 'main', sibling ? { ref: sibling.id, mode: 'tab-after' } : { mode: 'split-right' });
    }
    ctx.app.shell.activateById(w.id);
    return w;
  };
  const openModules = () => void ctx.app.commands.execute('godev:modules');
  const makers: Record<string, () => Widget> = {
    'godev:completion': () => new CompletionPanel(ctx),
    'godev:inspector': () => new InspectorPanel(ctx, openModules),
    'godev:refactor': () => new RefactorPanel(ctx),
    'godev:test-lab': () => new TestLabPanel(ctx),
    'godev:debugger': () => new DebuggerPanel(ctx),
    'godev:modules': () => new ModulePanel(ctx),
    'godev:database': () => new DatabasePanel(ctx),
  };
  for (const t of TOOLS) {
    ctx.app.commands.addCommand(t.id, {
      label: t.label,
      caption: t.caption,
      icon: t.icon,
      execute: args => {
        if (t.id === 'godev:file-creator') return openFileCreator(ctx, (args?.kind as string) || 'main');
        return show(t.id, makers[t.id]);
      },
    });
  }
}
