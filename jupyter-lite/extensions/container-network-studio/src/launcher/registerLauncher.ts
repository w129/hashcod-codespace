// Where the studio appears: a «Container Network Studio» section of the Launcher (eight cards with their icons) and ONE button in
// the top bar with the owner's icon, after Vim Motion Studio's. The button opens a selection panel: the eight tools as tiles (icon,
// name, what it does), plus «Nuevo plugin CNI en Go»; arrows/Tab move, Enter opens, Esc or a click outside closes.
import type { JupyterFrontEnd } from '@jupyterlab/application';
import type { ILauncher } from '@jupyterlab/launcher';
import { Widget } from '@lumino/widgets';
import { TOOLS } from './registerCommands';
import { icons } from './registerIcons';

export const CATEGORY = 'Container Network Studio';

function tile(app: JupyterFrontEnd, id: string, label: string, caption: string, icon: typeof icons.studio, close: () => void, extra = ''): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'cns-pick__tile' + extra; b.setAttribute('role', 'menuitem'); b.dataset.command = id;
  const i = document.createElement('span'); i.className = 'cns-pick__icon';
  icon.element({ container: i, height: '34px', width: '34px' });
  const t = document.createElement('span'); t.className = 'cns-pick__text';
  const strong = document.createElement('strong'); strong.textContent = label;
  const small = document.createElement('small'); small.textContent = caption;
  t.append(strong, small); b.append(i, t);
  b.addEventListener('click', () => { close(); void app.commands.execute(id); });
  return b;
}

export function registerLauncher(app: JupyterFrontEnd, launcher: ILauncher | null): void {
  if (launcher) TOOLS.forEach((t, i) => launcher.add({ command: t.id, category: CATEGORY, rank: i }));
  const bar = new Widget();
  bar.id = 'cns-topbar';
  bar.addClass('cns-topbar');
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'cns-topbar__btn';
  b.title = `${CATEGORY} — diseñar, validar y simular redes de contenedores`;
  b.setAttribute('aria-label', CATEGORY); b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false');
  icons.studio.element({ container: b, height: '22px', width: '22px' });
  let panel: HTMLElement | null = null;
  const close = () => { if (!panel) return; panel.remove(); panel = null; b.setAttribute('aria-expanded', 'false'); document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', keys, true); };
  const outside = (e: MouseEvent) => { if (panel && !panel.contains(e.target as Node) && !b.contains(e.target as Node)) close(); };
  const keys = (e: KeyboardEvent) => {
    if (!panel) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); b.focus(); return; }
    const items = [...panel.querySelectorAll<HTMLButtonElement>('.cns-pick__tile')], i = items.indexOf(document.activeElement as HTMLButtonElement);
    const cols = window.innerWidth < 640 ? 1 : 2;
    const go = (n: number) => { e.preventDefault(); items[(n + items.length) % items.length]?.focus(); };
    if (e.key === 'ArrowRight') go(i + 1); else if (e.key === 'ArrowLeft') go(i - 1); else if (e.key === 'ArrowDown') go(i + cols); else if (e.key === 'ArrowUp') go(i - cols);
  };
  const open = () => {
    panel = document.createElement('div');
    panel.className = 'cns-pick'; panel.setAttribute('role', 'menu'); panel.setAttribute('aria-label', CATEGORY);
    const head = document.createElement('div'); head.className = 'cns-pick__head';
    const hi = document.createElement('span'); icons.studio.element({ container: hi, height: '28px', width: '28px' });
    const ht = document.createElement('div'); ht.innerHTML = '<strong></strong><small>Diseño, validación y simulación de redes CNI · modo local</small>';
    ht.querySelector('strong')!.textContent = CATEGORY;
    head.append(hi, ht);
    const grid = document.createElement('div'); grid.className = 'cns-pick__grid';
    for (const t of TOOLS) grid.append(tile(app, t.id, t.label, t.caption, t.icon, close));
    const foot = tile(app, 'cns:go-plugin', 'Nuevo plugin CNI en Go', 'Proyecto con la biblioteca oficial, abierto en Go Dev Studio', icons.studio, close, ' cns-pick__tile--wide');
    panel.append(head, grid, foot);
    document.body.append(panel);
    const r = b.getBoundingClientRect(), w = Math.min(560, window.innerWidth - 16);
    panel.style.width = `${w}px`;
    panel.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
    panel.style.top = `${r.bottom + 6}px`;
    b.setAttribute('aria-expanded', 'true');
    document.addEventListener('mousedown', outside, true); document.addEventListener('keydown', keys, true);
    (grid.firstElementChild as HTMLElement | null)?.focus();
  };
  b.addEventListener('click', () => (panel ? close() : open()));
  bar.node.append(b);
  bar.disposed.connect(close);
  app.shell.add(bar, 'top', { rank: 112 });
}
