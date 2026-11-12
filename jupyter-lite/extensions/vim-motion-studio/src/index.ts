// Vim Motion Studio for the Hashcod Codespace JupyterLab: Vim modal editing in file editors and notebook cells, on the
// @replit/codemirror-vim engine (MIT), plus Ex commands, macros guard, mappings, settings and Go Dev Studio commands. See README.md.
import type { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { ICommandPalette } from '@jupyterlab/apputils';
import { IEditorExtensionRegistry } from '@jupyterlab/codemirror';
import { IEditorTracker } from '@jupyterlab/fileeditor';
import { ILauncher } from '@jupyterlab/launcher';
import { IMainMenu } from '@jupyterlab/mainmenu';
import { INotebookTracker } from '@jupyterlab/notebook';
import { ISettingRegistry } from '@jupyterlab/settingregistry';
import { IStatusBar } from '@jupyterlab/statusbar';
import { activate, PLUGIN_ID } from './activation/activatePlugin';

const plugin: JupyterFrontEndPlugin<void> = {
  id: PLUGIN_ID,
  description: 'Vim Motion Studio: edición modal Vim en JupyterLab',
  autoStart: true,
  requires: [IEditorExtensionRegistry],
  optional: [ISettingRegistry, IEditorTracker, INotebookTracker, ILauncher, IStatusBar, ICommandPalette, IMainMenu],
  activate: (app: JupyterFrontEnd, extensions: IEditorExtensionRegistry, settings: ISettingRegistry | null, files: IEditorTracker | null,
    notebooks: INotebookTracker | null, launcher: ILauncher | null, statusBar: IStatusBar | null, palette: ICommandPalette | null, menu: IMainMenu | null): void => {
    activate({ app, extensions, settings, files, notebooks, launcher, statusBar, palette, menu });
  },
};

export default plugin;
