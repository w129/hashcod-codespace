// Where the tools appear: a «Go Dev Studio» section of the Launcher (eight cards) and eight icon buttons in the top bar, right of
// the Help menu (rank just after the main menu, before the top bar's spacer), each running the same command.
import type { JupyterFrontEnd } from '@jupyterlab/application';
import type { ILauncher } from '@jupyterlab/launcher';
import { Widget } from '@lumino/widgets';
import { TOOLS } from './registerCommands';

export function registerLauncher(app: JupyterFrontEnd, launcher: ILauncher | null): void {
  if (launcher) TOOLS.forEach((t, i) => launcher.add({ command: t.id, category: 'Go Dev Studio', rank: i }));
  const bar = new Widget();
  bar.id = 'godev-topbar';
  bar.addClass('godev-topbar');
  bar.node.setAttribute('role', 'toolbar');
  bar.node.setAttribute('aria-label', 'Go Dev Studio');
  for (const t of TOOLS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'godev-topbar__btn';
    b.title = `${t.label} — ${t.caption}`;
    b.setAttribute('aria-label', t.label);
    b.dataset.command = t.id;
    t.icon.element({ container: b, height: '22px', width: '22px' });
    b.addEventListener('click', () => void app.commands.execute(t.id));
    bar.node.append(b);
  }
  app.shell.add(bar, 'top', { rank: 110 });
}
