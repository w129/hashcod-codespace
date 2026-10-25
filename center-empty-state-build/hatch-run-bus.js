// Pub/sub bridge so the "run" button on any of the 38 Hatch Command code panes can push a generated
// command into the single, editor-wide CodeBlockCommand widget at the top of Hatch, without prop-drilling
// through every pane's call site — same shape as hatch-pane-registry.js.
let current = null;
let token = 0;
const listeners = new Set();

export function pushRunCommand(entry) {
  current = entry;
  token += 1;
  listeners.forEach((fn) => fn());
}

export function getRunCommand() {
  return current;
}

export function getRunToken() {
  return token;
}

export function subscribeRun(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
