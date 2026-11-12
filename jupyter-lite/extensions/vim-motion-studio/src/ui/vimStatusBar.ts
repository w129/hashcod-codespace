// «VIM: NORMAL» in JupyterLab's status bar: the mode of the focused editor (from the engine's mode events), the macro being
// recorded, and a click toggles Vim on or off everywhere.
import { Widget } from '@lumino/widgets';
import type { ModeLabel } from '../core/modeController';

export class VimStatus extends Widget {
  private label = document.createElement('span');
  private rec = document.createElement('span');

  constructor(toggle: () => void) {
    super({ node: document.createElement('button') });
    const b = this.node as HTMLButtonElement;
    b.type = 'button';
    this.addClass('vms-status');
    this.label.className = 'vms-status__mode';
    this.rec.className = 'vms-status__rec';
    b.append(this.label, this.rec);
    b.addEventListener('click', toggle);
    this.setMode('OFF', false);
  }

  setMode(mode: ModeLabel, enabled: boolean, recording?: string): void {
    const text = enabled ? (mode === 'OFF' ? 'VIM' : `VIM: ${mode}`) : 'VIM: desactivado';
    this.label.textContent = text;
    this.rec.textContent = recording ? ` · grabando @${recording}` : '';
    this.node.dataset.mode = enabled ? mode : 'DISABLED';
    this.node.title = enabled ? 'Vim Motion Studio activo: pulsa para desactivarlo' : 'Vim Motion Studio desactivado: pulsa para activarlo';
    this.node.setAttribute('aria-label', text + (recording ? `, grabando macro en ${recording}` : ''));
  }
}
