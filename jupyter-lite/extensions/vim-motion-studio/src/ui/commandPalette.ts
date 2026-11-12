// Vim Motion Studio in the command palette and in the Settings menu: open the panel, turn Vim on/off.
import type { ICommandPalette } from '@jupyterlab/apputils';
import type { IMainMenu } from '@jupyterlab/mainmenu';
import { OPEN, TOGGLE } from './launcherWidget';

export function addToPaletteAndMenu(palette: ICommandPalette | null, menu: IMainMenu | null): void {
  for (const command of [TOGGLE, OPEN]) palette?.addItem({ command, category: 'Vim Motion Studio' });
  menu?.settingsMenu.addGroup([{ command: TOGGLE }, { command: OPEN }], 50);
}
