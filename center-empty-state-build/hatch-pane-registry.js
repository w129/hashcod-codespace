// Every Hatch Command code pane (the 6 core editors + the 32 extra language tablets) is mounted at once
// while Hatch is open — they just scroll off-screen, never unmount. Each one registers its live state
// here on every change, so the share dialog's FileTree can show and switch between all 38 for real,
// not just the one tablet whose Share button was clicked.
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
