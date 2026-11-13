// Base of the eight tool panels: header (icon, name, what it does, mode badge) and a body each tool fills. Panels re-render when
// the shared design changes, and free their resources (timers, subscriptions) when closed.
import { Widget } from '@lumino/widgets';
import type { LabIcon } from '@jupyterlab/ui-components';
import type { Studio } from '../shared/workspace';
import { badge, clear, h } from './dom';

export abstract class ToolPanel extends Widget {
  protected body: HTMLElement;
  protected modeEl: HTMLElement;
  constructor(protected studio: Studio, id: string, title: string, subtitle: string, icon: LabIcon) {
    super();
    this.id = id;
    this.addClass('cns-panel');
    this.title.label = title;
    this.title.icon = icon;
    this.title.closable = true;
    const mark = h('span', { class: 'cns-head__icon' });
    icon.element({ container: mark, height: '34px', width: '34px' });
    this.modeEl = h('span', { class: 'cns-head__mode' }, badge('Modo local', 'sim'));
    this.body = h('div', { class: 'cns-body' });
    this.node.append(h('header', { class: 'cns-head' }, mark, h('div', { class: 'cns-head__text' }, h('h2', null, title), h('p', null, subtitle)), this.modeEl), this.body);
    studio.changed.connect(this.onStudio, this);
    void studio.runtimeStatus().then(s => clear(this.modeEl, s.mode === 'runtime' ? badge('Runtime disponible', 'real', s.reason) : badge('Modo local · diseño y simulación', 'sim', s.reason)));
  }
  protected onAfterAttach(): void { this.render(); }
  private onStudio(_: Studio, reason: string): void { if (this.isAttached) this.refresh(reason); }
  /** Full render. */
  abstract render(): void;
  /** Called when the shared design changes (default: full render that keeps the focused field and the caret). */
  protected refresh(_reason: string): void { this.rerender(); }
  /** Re-renders keeping focus: typing in a field re-renders the panel, the same field (by position) gets the focus back. */
  protected rerender(): void {
    const fields = () => [...this.node.querySelectorAll<HTMLElement>('input, select, textarea, button')];
    const active = document.activeElement as HTMLInputElement | null;
    const index = active && this.node.contains(active) ? fields().indexOf(active) : -1;
    const sel = index >= 0 && 'selectionStart' in active! ? [active!.selectionStart, active!.selectionEnd] : null;
    const scroll = this.body.scrollTop;
    this.render();
    this.body.scrollTop = scroll;
    if (index >= 0) {
      const el = fields()[index] as HTMLInputElement | undefined;
      if (el) { el.focus({ preventScroll: true }); if (sel && sel[0] !== null && typeof el.setSelectionRange === 'function' && /^(text|search|)$/.test(el.type ?? '')) try { el.setSelectionRange(sel[0], sel[1]); } catch { /* not a text field */ } }
    }
  }
  dispose(): void { if (this.isDisposed) return; this.studio.changed.disconnect(this.onStudio, this); super.dispose(); }
}

/** A clear, always-visible statement of what is simulated. */
export function simNotice(text: string): HTMLElement { return h('p', { class: 'cns-notice cns-notice--sim', role: 'note' }, h('strong', null, 'Simulación. '), text); }
