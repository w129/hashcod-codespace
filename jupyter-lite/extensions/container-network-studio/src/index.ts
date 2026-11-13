// Container Network Studio for the Hashcod Codespace JupyterLab: design, validate, simulate and export container networks (CNI) —
// eight tools in a «Container Network Studio» Launcher section and a top-bar button. Startup only registers commands and the
// button; tools, the WebAssembly engine and monitors load when a tool opens. See README.md (what it does and what it cannot do).
import type { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { ICommandPalette } from '@jupyterlab/apputils';
import { ILauncher } from '@jupyterlab/launcher';
import { ISettingRegistry } from '@jupyterlab/settingregistry';
import { Studio } from './shared/workspace';
import { PLUGIN_ID, SettingsStore } from './shared/settings';
import { registerCommands, TOOLS } from './launcher/registerCommands';
import { CATEGORY, registerLauncher } from './launcher/registerLauncher';
import { icons } from './launcher/registerIcons';
import { registerVimCommands } from './integrations/vimMotionStudio';
import { createGoPlugin } from './integrations/goDevStudio';

const plugin: JupyterFrontEndPlugin<void> = {
  id: PLUGIN_ID,
  description: 'Container Network Studio: redes de contenedores (CNI) en JupyterLab',
  autoStart: true,
  optional: [ILauncher, ICommandPalette, ISettingRegistry],
  activate: (app: JupyterFrontEnd, launcher: ILauncher | null, palette: ICommandPalette | null, registry: ISettingRegistry | null): void => {
    const settings = new SettingsStore();
    const studio = new Studio(app, settings);
    registerCommands(studio);
    app.commands.addCommand('cns:go-plugin', { label: 'Nuevo plugin CNI en Go (Go Dev Studio)', caption: 'Proyecto Go con la biblioteca oficial de CNI, abierto en Go Dev Studio', icon: icons.studio, execute: () => createGoPlugin(studio) });
    registerLauncher(app, launcher);
    if (palette) { for (const t of TOOLS) palette.addItem({ command: t.id, category: CATEGORY }); palette.addItem({ command: 'cns:go-plugin', category: CATEGORY }); }
    void settings.connect(registry).then(() => settings.current.registerVimCommands ? registerVimCommands(app) : []);
    (window as unknown as { __cns?: Studio }).__cns = studio;   // for the e2e tests and power users in the browser console
  },
};

export default plugin;
