// Wires everything together. Startup does almost nothing: it registers the editor extension (empty until Vim is on), commands,
// the Launcher card, the top-bar button and the status bar item. The Vim engine is configured once; editors get it only while
// Vim is enabled for their file type, and lose it at once when it is turned off.
import type { JupyterFrontEnd } from '@jupyterlab/application';
import { MainAreaWidget, type ICommandPalette } from '@jupyterlab/apputils';
import type { IEditorExtensionRegistry } from '@jupyterlab/codemirror';
import type { IEditorTracker } from '@jupyterlab/fileeditor';
import type { ILauncher } from '@jupyterlab/launcher';
import type { IMainMenu } from '@jupyterlab/mainmenu';
import type { INotebookTracker } from '@jupyterlab/notebook';
import type { ISettingRegistry } from '@jupyterlab/settingregistry';
import type { IStatusBar } from '@jupyterlab/statusbar';
import { configureEngine, defineExternalEx, installEngine, macroState, onAfterKey } from '../core/vimEngine';
import { enabledFor } from '../settings/defaults';
import { SettingsManager } from '../settings/settingsManager';
import { ViewRegistry } from '../integrations/codemirror';
import { Editors, makeHost } from '../integrations/jupyterlab';
import { setupNotebookEscape } from '../integrations/notebooks';
import { setupSubstitutePreview } from '../integrations/substitutePreview';
import { registerEditorExtension } from './editorRegistry';
import { ConfigPanel } from '../ui/configurationPanel';
import { VimStatus } from '../ui/vimStatusBar';
import { LAUNCH, OPEN, TOGGLE, addToLauncher, addTopButton } from '../ui/launcherWidget';
import { addToPaletteAndMenu } from '../ui/commandPalette';
import { vimIcon } from '../ui/icons';

export const PLUGIN_ID = '@hashcod/vim-motion-studio:plugin';

export interface Deps {
  app: JupyterFrontEnd; extensions: IEditorExtensionRegistry; settings: ISettingRegistry | null; files: IEditorTracker | null; notebooks: INotebookTracker | null;
  launcher: ILauncher | null; statusBar: IStatusBar | null; palette: ICommandPalette | null; menu: IMainMenu | null;
}

export function activate(d: Deps): void {
  const { app } = d;
  const settings = new SettingsManager();
  const views = new ViewRegistry();
  const editors = new Editors(d.files, d.notebooks);
  const host = makeHost(app, editors, views, () => settings.current.relativeLineNumbers);
  installEngine(host);
  views.onCommandDone = view => host.endUndoStep(view);

  views.decide = view => {
    const s = settings.current;
    const owner = editors.ownerOf(view);
    const path = owner?.path ?? '';
    const on = enabledFor(s, path);
    const relative = on && (editors.relative.get(view) ?? s.relativeLineNumbers);
    queueMicrotask(() => editors.syncNumbers(view, relative));
    return { vim: on, relative, insert: s.startInInsert && owner?.kind !== 'notebook' };   // notebooks keep NORMAL: Esc there also leaves the cell
  };

  // status bar
  const status = new VimStatus(() => void app.commands.execute(TOGGLE));
  const showStatus = () => {
    const s = settings.current;
    const ms = macroState();
    status.setMode(views.modeOf(views.current), s.enabled, ms.recording ? ms.register : undefined);
    status.node.dataset.editors = String(views.count);
  };
  views.onMode = view => { if (view === views.current) showStatus(); panel?.refreshRegisters(); };
  views.onFocus = () => showStatus();
  onAfterKey(() => showStatus());
  views.onChange = () => { status.node.dataset.editors = String(views.count); };
  d.statusBar?.registerStatusItem('vim-studio:mode', { item: status, align: 'left', rank: 4, isActive: () => settings.current.showModeIndicator });

  // panel
  let panel: ConfigPanel | null = null;
  let area: MainAreaWidget<ConfigPanel> | null = null;
  const openPanel = () => {
    if (!area || area.isDisposed) {
      panel = new ConfigPanel(app, settings, () => views.count);
      area = new MainAreaWidget({ content: panel });
      area.id = 'vim-studio-config-area';
      area.title.label = 'Vim Motion Studio';
      area.title.icon = vimIcon;
      area.title.closable = true;
    }
    if (!area.isAttached) app.shell.add(area, 'main');
    app.shell.activateById(area.id);
  };

  app.commands.addCommand(TOGGLE, {
    label: () => settings.current.enabled ? 'Desactivar Vim (Vim Motion Studio)' : 'Activar Vim (Vim Motion Studio)',
    caption: 'Activa o desactiva la edición modal Vim en todos los editores',
    isToggled: () => settings.current.enabled,
    execute: () => settings.set('enabled', !settings.current.enabled),
  });
  // Other extensions add their own Ex commands here (optional integration: if Vim Motion Studio is absent they simply skip it).
  app.commands.addCommand('vim-studio:define-ex', {
    label: 'Registrar un comando Ex de otra extensión',
    describedBy: { args: { type: 'object', properties: { name: { type: 'string' }, command: { type: 'string' }, label: { type: 'string' } }, required: ['name', 'command'] } },
    execute: args => {
      const problem = defineExternalEx(String(args?.name ?? ''), String(args?.command ?? ''), String(args?.label ?? ''));
      if (problem) throw new Error(`:${args?.name}: ${problem}`);
      return true;
    },
  });
  app.commands.addCommand(OPEN, { label: 'Configurar Vim Motion Studio', caption: 'Atajos, registros, macros, .vimrc y Go Dev Studio', icon: vimIcon, execute: openPanel });
  app.commands.addCommand(LAUNCH, {
    label: 'Vim Motion Studio', caption: 'Edición modal Vim en JupyterLab', icon: vimIcon,
    execute: () => settings.current.launcherAction === 'toggle' ? settings.set('enabled', !settings.current.enabled) : openPanel(),
  });

  const apply = () => {
    const problems = configureEngine(settings.current);
    panel?.setProblems(problems);
    views.applyAll();
    showStatus();
    app.commands.notifyCommandChanged(TOGGLE);
  };
  settings.onChange(apply);
  void settings.load(d.settings, PLUGIN_ID).then(apply);

  setupNotebookEscape(app, d.notebooks);
  setupSubstitutePreview(() => settings.current.substitutePreviewThreshold);
  addToLauncher(d.launcher);
  addTopButton(app);
  addToPaletteAndMenu(d.palette, d.menu);
  registerExtension(d, views);
  // a new notebook cell or file editor has no owner yet when its view is created: re-check once it is attached
  d.files?.widgetAdded.connect(() => queueMicrotask(() => views.applyAll()));
  d.notebooks?.widgetAdded.connect((_, nb) => { queueMicrotask(() => views.applyAll()); nb.content.model?.cells.changed.connect(() => queueMicrotask(() => views.applyAll())); });
}

function registerExtension(d: Deps, views: ViewRegistry): void { registerEditorExtension(d.extensions, views); }
