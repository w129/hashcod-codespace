import { useSyncExternalStore } from 'react';

// The tools sold apart from Hashcod Pro (PSOT certificate, Jupyter MFA, Hashcod Craft) that an administrator assigned to this
// account (account-addons-lib.php). The server writes them into <body data-hashcod-addons="jupyter,craft"> and returns them as
// `addons` from /api/platform-period; a tool not listed here is not shown. The server refuses its files all the same.
export const ADDON_KEYS = ['psot', 'jupyter', 'craft'];
const listeners = new Set();
let snapshot;
const clean = list => Object.freeze(ADDON_KEYS.filter(key => Array.isArray(list) && list.includes(key)));
function bootstrap() { return clean(String(document.body?.dataset.hashcodAddons || '').split(',')); }
export function getAddonsSnapshot() { if (!snapshot) snapshot = bootstrap(); return snapshot; }
export function publishAddons(list) {
  if (!Array.isArray(list)) return;
  const next = clean(list), previous = getAddonsSnapshot();
  if (next.length === previous.length && next.every((key, i) => key === previous[i])) return;
  snapshot = next;
  for (const listener of listeners) listener();
}
function subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }
export function useAddons() { return useSyncExternalStore(subscribe, getAddonsSnapshot, getAddonsSnapshot); }
