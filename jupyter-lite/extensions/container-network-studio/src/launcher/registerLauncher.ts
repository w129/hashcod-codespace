// Where the studio appears: a «Container Network Studio» section of the Launcher (eight cards with their icons) and ONE button in
// the top bar with the owner's Container Network Studio icon, after Vim Motion Studio's, that opens a menu with the eight tools.
import type { JupyterFrontEnd } from '@jupyterlab/application';
import type { ILauncher } from '@jupyterlab/launcher';
import { Menu, Widget } from '@lumino/widgets';
import { TOOLS } from './registerCommands';
import { icons } from './registerIcons';

export const CATEGORY = 'Container Network Studio';

export function registerLauncher(app: JupyterFrontEnd, launcher: ILauncher | null): void {
  if (launcher) TOOLS.forEach((t, i) => launcher.add({ command: t.id, category: CATEGORY, rank: i }));
  const menu = new Menu({ commands: app.commands });
  menu.addClass('cns-menu');
  menu.title.label = CATEGORY;
  for (const t of TOOLS) menu.addItem({ command: t.id });
  menu.addItem({ type: 'separator' });
  menu.addItem({ command: 'cns:go-plugin' });
  const bar = new Widget();
  bar.id = 'cns-topbar';
  bar.addClass('cns-topbar');
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'cns-topbar__btn';
  b.title = `${CATEGORY} — diseñar, validar y simular redes de contenedores`;
  b.setAttribute('aria-label', CATEGORY); b.setAttribute('aria-haspopup', 'menu');
  icons.studio.element({ container: b, height: '22px', width: '22px' });
  b.addEventListener('click', () => { const r = b.getBoundingClientRect(); menu.open(r.left, r.bottom + 4); });
  bar.node.append(b);
  app.shell.add(bar, 'top', { rank: 112 });
}
