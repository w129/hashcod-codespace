type Child = Node | string | null | undefined | false;
type Attrs = Record<string, unknown> & { class?: string; on?: Record<string, (e: Event) => void> };

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs | null = null, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'on') for (const [ev, fn] of Object.entries(v as Record<string, (e: Event) => void>)) el.addEventListener(ev, fn);
    else if (k === 'class') el.className = String(v);
    else if (k in el && typeof v !== 'string') (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  return el;
}

export function clear(el: HTMLElement, ...children: (Child | Child[])[]): void { el.replaceChildren(); for (const c of children.flat()) if (c) el.append(typeof c === 'string' ? document.createTextNode(c) : c); }

export function button(label: string, onClick: () => void, kind: '' | 'primary' | 'ghost' | 'danger' = '', title?: string): HTMLButtonElement {
  return h('button', { class: `vms-btn${kind ? ' vms-btn--' + kind : ''}`, type: 'button', title, on: { click: () => onClick() } }, label);
}

export function badge(text: string, tone: 'ok' | 'warn' | 'error' | 'info' | 'muted' = 'muted'): HTMLElement { return h('span', { class: `vms-badge vms-badge--${tone}` }, text); }
