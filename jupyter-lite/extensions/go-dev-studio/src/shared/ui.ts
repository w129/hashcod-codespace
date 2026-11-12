// Small DOM toolkit shared by the eight tools: element builder, the panel frame (header, toolbar, body, status), empty/loading/
// error states, dialogs (confirm, form) and the diff preview used before any change is written.
import { Dialog, showDialog } from '@jupyterlab/apputils';
import type { LabIcon } from '@jupyterlab/ui-components';
import { Widget } from '@lumino/widgets';
import type { Change } from './types';

type Child = Node | string | null | undefined | false;
type Attrs = Record<string, unknown> & { class?: string; style?: string; on?: Record<string, (e: Event) => void> };

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs | null = null, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'on') for (const [ev, fn] of Object.entries(v as Record<string, (e: Event) => void>)) el.addEventListener(ev, fn);
      else if (k === 'class') el.className = String(v);
      else if (k === 'dataset') Object.assign(el.dataset, v as Record<string, string>);
      else if (k in el && typeof v !== 'string') (el as unknown as Record<string, unknown>)[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  return el;
}

export function clear(el: HTMLElement, ...children: (Child | Child[])[]): void {
  el.replaceChildren();
  for (const c of children.flat()) if (c) el.append(typeof c === 'string' ? document.createTextNode(c) : c);
}

export function button(label: string, onClick: () => void, opts: { kind?: 'primary' | 'danger' | 'ghost'; title?: string; disabled?: boolean; icon?: string } = {}): HTMLButtonElement {
  return h('button', { class: `godev-btn${opts.kind ? ' godev-btn--' + opts.kind : ''}`, type: 'button', title: opts.title, disabled: !!opts.disabled, on: { click: () => onClick() } },
    opts.icon ? h('span', { class: 'godev-btn__icon', 'aria-hidden': 'true' }, opts.icon) : null, label);
}

export function field(label: string, control: HTMLElement, hint?: string): HTMLElement {
  return h('label', { class: 'godev-field' }, h('span', { class: 'godev-field__label' }, label), control, hint ? h('span', { class: 'godev-field__hint' }, hint) : null);
}

export function input(value = '', attrs: Attrs = {}): HTMLInputElement {
  return h('input', { class: 'godev-input', value, spellcheck: false, ...attrs }) as HTMLInputElement;
}

export function select(options: Array<[string, string]>, value?: string): HTMLSelectElement {
  const s = h('select', { class: 'godev-input' }, ...options.map(([v, l]) => h('option', { value: v }, l)));
  if (value !== undefined) s.value = value;
  return s;
}

export function badge(text: string, tone: 'ok' | 'warn' | 'error' | 'info' | 'muted' = 'muted'): HTMLElement {
  return h('span', { class: `godev-badge godev-badge--${tone}` }, text);
}

export function emptyState(title: string, body: string, action?: HTMLElement): HTMLElement {
  return h('div', { class: 'godev-empty' }, h('div', { class: 'godev-empty__title' }, title), h('p', { class: 'godev-empty__body' }, body), action ?? null);
}

export function loadingState(text: string): HTMLElement {
  return h('div', { class: 'godev-loading', role: 'status' }, h('span', { class: 'godev-spinner', 'aria-hidden': 'true' }), text);
}

export function errorState(text: string, retry?: () => void): HTMLElement {
  return h('div', { class: 'godev-error', role: 'alert' }, h('span', null, text), retry ? button('Reintentar', retry, { kind: 'ghost' }) : null);
}

/** The frame of every tool: header with its icon, a toolbar, a scrolling body and a status line. */
export class ToolPanel extends Widget {
  readonly toolbar: HTMLElement;
  readonly body: HTMLElement;
  readonly status: HTMLElement;
  readonly subtitle: HTMLElement;

  constructor(id: string, title: string, subtitle: string, icon: LabIcon) {
    super();
    this.id = id;
    this.addClass('godev-panel');
    this.title.label = title;
    this.title.icon = icon;
    this.title.closable = true;
    const mark = h('span', { class: 'godev-panel__mark' });
    icon.element({ container: mark, height: '40px', width: '40px' });
    this.subtitle = h('p', { class: 'godev-panel__subtitle' }, subtitle);
    this.toolbar = h('div', { class: 'godev-toolbar', role: 'toolbar' });
    this.body = h('div', { class: 'godev-panel__body' });
    this.status = h('div', { class: 'godev-panel__status', role: 'status', 'aria-live': 'polite' });
    this.node.append(
      h('header', { class: 'godev-panel__header' }, mark, h('div', null, h('h2', { class: 'godev-panel__title' }, title), this.subtitle)),
      this.toolbar, this.body, this.status,
    );
  }

  setStatus(text: string, tone: 'ok' | 'warn' | 'error' | 'muted' = 'muted'): void {
    this.status.textContent = text;
    this.status.dataset.tone = tone;
  }
}

/** A unified diff, coloured, for the change previews. */
export function diffView(changes: Change[]): HTMLElement {
  return h('div', { class: 'godev-diff' }, ...changes.map(c => h('section', { class: 'godev-diff__file' },
    h('div', { class: 'godev-diff__name' }, c.file),
    h('pre', { class: 'godev-diff__body' }, ...c.diff.split('\n').filter((l, i) => i > 1 && l !== '').map(l =>
      h('span', { class: l.startsWith('+') ? 'godev-diff__add' : l.startsWith('-') ? 'godev-diff__del' : l.startsWith('@@') ? 'godev-diff__hunk' : '' }, l + '\n'))))));
}

class NodeBody extends Widget {
  constructor(node: HTMLElement, private valueFn?: () => unknown) { super({ node: h('div', { class: 'godev-dialog' }, node) }); }
  getValue(): unknown { return this.valueFn ? this.valueFn() : null; }
}

export async function confirm(title: string, body: HTMLElement | string, accept = 'Aceptar', danger = false): Promise<boolean> {
  const node = typeof body === 'string' ? h('p', null, body) : body;
  const r = await showDialog({ title, body: new NodeBody(node), buttons: [Dialog.cancelButton({ label: 'Cancelar' }), danger ? Dialog.warnButton({ label: accept }) : Dialog.okButton({ label: accept })] });
  return r.button.accept;
}

/** A dialog with a form; returns the values of the named inputs, or null if cancelled. */
export async function form(title: string, node: HTMLElement, accept: string, read: () => Record<string, string>): Promise<Record<string, string> | null> {
  const r = await showDialog({ title, body: new NodeBody(node, read), buttons: [Dialog.cancelButton({ label: 'Cancelar' }), Dialog.okButton({ label: accept })], focusNodeSelector: 'input, select' });
  return r.button.accept ? (r.value as Record<string, string>) : null;
}

export function fmtMs(ms: number): string { return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`; }

/** «1 fila», «3 filas»: Spanish plurals ending in a vowel. */
export function plural(n: number, word: string): string { return `${n} ${n === 1 ? word : word + 's'}`; }
