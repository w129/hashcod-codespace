// Tiny DOM helpers shared by the tool panels (same approach as Vim Motion Studio's ui/dom.ts).
type Child = Node | string | number | null | undefined | false;
type Attrs = Record<string, unknown> & { class?: string; on?: Record<string, (e: Event) => void> };

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs | null = null, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'on') for (const [ev, fn] of Object.entries(v as Record<string, (e: Event) => void>)) el.addEventListener(ev, fn);
    else if (k === 'class') el.className = String(v);
    else if (k === 'html') el.innerHTML = String(v);   // only for our own static SVG art (ui/art.ts), never for user text
    else if (k in el && typeof v !== 'string') (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  return el;
}
export function clear(el: HTMLElement, ...children: (Child | Child[])[]): void { el.replaceChildren(); for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(typeof c === 'string' || typeof c === 'number' ? String(c) : c); }
export function button(label: string, onClick: () => void, kind: '' | 'primary' | 'ghost' | 'danger' = '', extra: Attrs = {}): HTMLButtonElement {
  return h('button', { class: `cns-btn${kind ? ' cns-btn--' + kind : ''}`, type: 'button', ...extra, on: { click: () => onClick() } }, label);
}
export function badge(text: string, tone: 'ok' | 'warn' | 'error' | 'info' | 'muted' | 'sim' | 'real' = 'muted', title?: string): HTMLElement { return h('span', { class: `cns-badge cns-badge--${tone}`, title }, text); }
export function select(options: [string, string][], value: string, onChange: (v: string) => void, attrs: Attrs = {}): HTMLSelectElement {
  const s = h('select', { class: 'cns-input', ...attrs, on: { change: e => onChange((e.target as HTMLSelectElement).value) } }, ...options.map(([v, l]) => h('option', { value: v }, l)));
  s.value = value; return s;
}
export function input(value: string, onChange: (v: string) => void, attrs: Attrs = {}): HTMLInputElement {
  return h('input', { class: 'cns-input', value, ...attrs, on: { input: e => onChange((e.target as HTMLInputElement).value), ...(attrs.on ?? {}) } });
}
export function field(label: string, control: HTMLElement, error?: string, hint?: string): HTMLElement {
  return h('label', { class: `cns-field${error ? ' cns-field--error' : ''}` }, h('span', { class: 'cns-field__label' }, label), control, error ? h('em', { class: 'cns-field__error', role: 'alert' }, error) : hint ? h('small', { class: 'cns-field__hint' }, hint) : null);
}
export function table(head: string[], rows: (Child | Child[])[][], attrs: Attrs = {}): HTMLTableElement {
  return h('table', { class: 'cns-table', ...attrs }, h('thead', null, h('tr', null, ...head.map(x => h('th', { scope: 'col' }, x)))), h('tbody', null, ...rows.map(r => h('tr', null, ...r.map(c => h('td', null, c))))));
}
export function section(title: string, ...children: (Child | Child[])[]): HTMLElement { return h('section', { class: 'cns-card' }, h('h3', { class: 'cns-card__title' }, title), ...children); }
/** Gives the user a file (a download from the browser). */
export function download(name: string, text: string, type = 'application/json'): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
/** Asks the user for a local file (text) through the browser's picker. */
export function pickFile(accept: string): Promise<{ name: string; text: string } | null> {
  return new Promise(resolve => {
    const i = h('input', { type: 'file', accept, style: 'display:none' });
    i.addEventListener('change', async () => { const f = i.files?.[0]; i.remove(); if (!f) return resolve(null); if (f.size > 2 * 1024 * 1024) return resolve(null); resolve({ name: f.name, text: await f.text() }); });
    document.body.append(i); i.click();
  });
}
