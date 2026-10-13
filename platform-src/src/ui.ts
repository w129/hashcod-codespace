/** Helpers compartidos por los módulos TypeScript de la plataforma. */

declare global {
  interface Window {
    openDynamoToolWindow(e?: Event): void;
    closeDynamoToolWindow(e?: Event): void;
    switchDynamoTab(tab: string): void;
    copyDynamoMarkdown(): void;
    runDynamoInference(): Promise<void>;
    openStrixToolWindow(e?: Event): void;
    closeStrixToolWindow(e?: Event): void;
    runStrixScan(): void;
    copyStrixReport(): void;
  }
}

/** Escapa texto no confiable antes de meterlo en innerHTML (XSS). */
export function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string
  ));
}

export function byId<T extends HTMLElement = HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

const OPEN_STYLES: ReadonlyArray<readonly [string, string]> = [
  ['display', 'flex'], ['opacity', '1'], ['pointer-events', 'auto'], ['visibility', 'visible'], ['z-index', '999999'],
];
const CLOSE_STYLES: ReadonlyArray<readonly [string, string]> = [
  ['display', 'none'], ['opacity', '0'], ['pointer-events', 'none'],
];

function swallow(e?: Event): void {
  e?.preventDefault?.();
  e?.stopPropagation?.();
}

export function openOverlay(id: string, e?: Event): HTMLElement | null {
  swallow(e);
  const overlay = byId(id);
  if (!overlay) return null;
  overlay.classList.add('is-open', 'open');
  overlay.setAttribute('aria-hidden', 'false');
  for (const [prop, val] of OPEN_STYLES) overlay.style.setProperty(prop, val, 'important');
  return overlay;
}

export function closeOverlay(id: string, e?: Event): void {
  swallow(e);
  const overlay = byId(id);
  if (!overlay) return;
  overlay.classList.remove('is-open', 'open');
  overlay.setAttribute('aria-hidden', 'true');
  for (const [prop, val] of CLOSE_STYLES) overlay.style.setProperty(prop, val, 'important');
}

export async function copyText(text: string, okMessage: string): Promise<void> {
  if (!navigator.clipboard) return;
  await navigator.clipboard.writeText(text);
  alert(okMessage);
}

/** Ejecuta `fn` cuando el DOM ya está listo (o ahora mismo si ya lo está). */
export function whenReady(fn: () => void): void {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn);
  else fn();
}
