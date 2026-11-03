// Mounted code panes register their live source for the shared file tree, including filtered batches.
const panes = new Map();
const listeners = new Set();

function notify() { listeners.forEach((fn) => fn()); }

export function registerPane(entry) {
  panes.set(entry.id, entry);
  notify();
}

export function unregisterPane(id) {
  panes.delete(id);
  notify();
}

export function getPanes() {
  return [...panes.values()];
}

export function getPane(id) {
  return panes.get(id) ?? null;
}

export function subscribePanes(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

