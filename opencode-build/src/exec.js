// Sentinel-based command-output capture on top of vm.js's startVm()/api.run()/onOutput: the classic
// expect-style technique (type a command, then a marker that prints the real exit code, and cut the
// terminal stream at that marker) turned into a clean {stdout, exitCode} promise for one tool call at a time.
// `feed` is wired into startVm()'s onOutput BEFORE the VM exists, and `bind(api)` is called once it does
// (api.run() is only needed once a command is actually sent).
const SENTINEL = '__OPENCODE_DONE_';

export function makeExecutor() {
  let buffer = '', pending = null, api = null;

  function feed(chunk) {
    buffer += new TextDecoder().decode(chunk);
    if (!pending) return;
    // marker shape: __OPENCODE_DONE_<token>:<exitCode>__ (the exit code is printed INSIDE the marker by the shell itself)
    const re = new RegExp(`${SENTINEL}${pending.token}:(-?\\d+)__`);
    const match = buffer.match(re);
    if (!match) return;
    const before = buffer.slice(0, match.index);
    const exitCode = Number(match[1]);
    buffer = buffer.slice(match.index + match[0].length);
    const { resolve, echoLen } = pending;
    pending = null;
    resolve({ stdout: stripEcho(before, echoLen), exitCode });
  }

  // v86's serial line echoes the typed command back before the real output: trim exactly what we sent plus its newline.
  function stripEcho(text, echoLen) {
    let out = text;
    if (out.startsWith(' ')) out = out.slice(1); // leading space keeps it out of bash history (vm.js convention)
    const nl = out.indexOf('\n');
    if (nl !== -1 && nl <= echoLen + 2) out = out.slice(nl + 1);
    return out.replace(/\r/g, '');
  }

  function bind(vmApi) { api = vmApi; }

  /** Runs one shell command inside the VM and resolves with its real stdout+stderr (merged) and exit code. */
  function run(command, { timeoutMs = 30000 } = {}) {
    if (!api) return Promise.reject(new Error('La VM todavía no arrancó.'));
    if (pending) return Promise.reject(new Error('Ya hay un comando en ejecución en la VM.'));
    const token = Math.random().toString(36).slice(2, 10);
    const full = `${command}; __rc=$?; echo "${SENTINEL}${token}:${'$'}{__rc}__"`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { if (pending?.token === token) { pending = null; reject(new Error(`El comando no respondió en ${timeoutMs / 1000}s.`)); } }, timeoutMs);
      pending = { token, echoLen: full.length, resolve: result => { clearTimeout(timer); resolve(result); } };
      buffer = '';
      api.run(full);
    });
  }

  return { feed, bind, run };
}
