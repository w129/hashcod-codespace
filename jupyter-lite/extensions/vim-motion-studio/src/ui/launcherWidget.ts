// Where Vim Motion Studio appears: a Launcher card (section «Go Dev Studio», next to its tools) and a button with the owner's icon
// in the top bar, right after Go Dev Studio's eight buttons.
import type { JupyterFrontEnd } from '@jupyterlab/application';
import type { ILauncher } from '@jupyterlab/launcher';
import { Widget } from '@lumino/widgets';
import { vimIcon } from './icons';

export const OPEN = 'vim-studio:open';
export const LAUNCH = 'vim-studio:launcher';
export const TOGGLE = 'vim-studio:toggle';

export function addToLauncher(launcher: ILauncher | null): void {
  if (launcher) launcher.add({ command: LAUNCH, category: 'Go Dev Studio', rank: 8 });
}

export function addTopButton(app: JupyterFrontEnd): void {
  const w = new Widget({ node: document.createElement('div') });
  w.id = 'vim-studio-topbar';
  w.addClass('vms-topbar');
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'vms-topbar__btn';
  b.title = 'Vim Motion Studio — edición modal Vim';
  b.setAttribute('aria-label', 'Vim Motion Studio');
  b.dataset.command = OPEN;
  vimIcon.element({ container: b, height: '22px', width: '22px' });
  b.addEventListener('click', () => void app.commands.execute(OPEN));
  w.node.append(b);
  app.shell.add(w, 'top', { rank: 111 });
}
