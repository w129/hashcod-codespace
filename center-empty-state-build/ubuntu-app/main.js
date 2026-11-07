// Hashcod · Ubuntu: a REAL Ubuntu Server 24.04 LTS virtual machine, created and run by Multipass (canonical/multipass,
// GPL-3.0) on the user's OWN computer, opened here through the opt-in Hashcod local terminal agent (local-agent/): the agent
// only answers this site, only after the user approves the pairing on their machine, and its token lives in memory only.
// Served as an isolated app at /apps/ubuntu/ (ubuntu-app.php: own CSP; connect-src limited to the agent's loopback ports).
// Look: Ubuntu's terminal (aubergine #300A24, Tango palette, Ubuntu Mono) under a Unity-style top panel as recreated by
// unite-shell (hardpixel/unite-shell, GPL-3.0: window buttons and title in the top panel, date on the right), and the
// Ubuntu Server installer's (subiquity) bracketed buttons for the status screens. Original code; nothing copied.
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { detectAgent, pairAgent, openSession } from '../../bash-vm-build/src/local-agent.js';
import './ubuntu.css';

export const INSTANCE = 'hashcod-ubuntu';
const SESSION_KEY = 'hashcod-ubuntu-session';
const os = /Win/i.test(navigator.platform || navigator.userAgent) ? 'windows' : /Mac/i.test(navigator.platform || navigator.userAgent) ? 'mac' : 'linux';

/** The command typed into the user's own shell: create the VM once (Ubuntu 24.04 LTS, sized for Cloudroom and its agents:
 *  2 CPU, 4 GB RAM, 20 GB disk; Multipass's default 1 GB / 5 GB is too small), then open its console. */
export function launchCommand(system) {
  return system === 'windows'
    ? `$n='${INSTANCE}'; multipass info $n *> $null; if ($LASTEXITCODE -ne 0) { multipass launch 24.04 --name $n --cpus 2 --memory 4G --disk 20G }; multipass shell $n\r`
    : `n=${INSTANCE}; multipass info "$n" >/dev/null 2>&1 || multipass launch 24.04 --name "$n" --cpus 2 --memory 4G --disk 20G; multipass shell "$n"\n`;
}
const INSTALL = {
  windows: 'winget install Canonical.Multipass',
  mac: 'brew install --cask multipass',
  linux: 'sudo snap install multipass',
};
/** One line that installs (first time) and opens the Hashcod local terminal in the user's own window; served by this platform. */
export function agentCommand(system, origin = location.origin) {
  return system === 'windows' ? `irm "${origin}/servidor/terminal.ps1" | iex` : `curl -fsSL "${origin}/servidor/terminal.sh" | sh`;
}
const AGENT = { windows: agentCommand('windows'), mac: agentCommand('mac'), linux: agentCommand('linux') };
const THEME = { background: '#300a24', foreground: '#ffffff', cursor: '#ffffff', cursorAccent: '#300a24', selectionBackground: '#b5d5ff66',
  black: '#2e3436', red: '#cc0000', green: '#4e9a06', yellow: '#c4a000', blue: '#3465a4', magenta: '#75507b', cyan: '#06989a', white: '#d3d7cf',
  brightBlack: '#555753', brightRed: '#ef2929', brightGreen: '#8ae234', brightYellow: '#fce94f', brightBlue: '#729fcf', brightMagenta: '#ad7fa8', brightCyan: '#34e2e2', brightWhite: '#eeeeec' };

const h = (tag, attrs = {}, ...children) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === 'on') for (const [e, fn] of Object.entries(v)) el.addEventListener(e, fn); else if (v !== undefined && v !== null) el.setAttribute(k, v); }
  for (const c of children.flat()) if (c !== null && c !== undefined) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
};
const close = () => window.parent !== window && window.parent.postMessage({ type: 'hashcod-ubuntu:close' }, location.origin);

function start() {
  const root = document.getElementById('app');
  const title = h('span', { class: 'ubu-title' }, 'Ubuntu Server');
  const status = h('span', { class: 'ubu-status', 'data-state': 'idle' }, h('i', { 'aria-hidden': 'true' }), h('span', {}, 'Sin conectar'));
  const clock = h('time', { class: 'ubu-clock' });
  const tick = () => { clock.textContent = new Date().toLocaleString('es', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
  tick(); setInterval(tick, 20000);
  const actions = h('span', { class: 'ubu-actions' });
  const panel = h('header', { class: 'ubu-panel' },
    h('span', { class: 'ubu-buttons' },
      h('button', { type: 'button', class: 'ubu-btn ubu-btn--close', 'aria-label': 'Cerrar Ubuntu', title: 'Cerrar (la máquina sigue encendida en tu equipo)', on: { click: close } }, '×'),
      h('span', { class: 'ubu-btn', 'aria-hidden': 'true' }, '–'), h('span', { class: 'ubu-btn', 'aria-hidden': 'true' }, '□')),
    title, h('span', { class: 'ubu-spacer' }), actions, status, clock);
  const termBox = h('div', { class: 'ubu-term', 'aria-label': 'Consola de Ubuntu' });
  const overlay = h('div', { class: 'ubu-overlay', role: 'dialog', 'aria-modal': 'false', 'aria-live': 'polite' });
  root.append(panel, h('main', { class: 'ubu-stage' }, termBox, overlay));

  const term = new Terminal({ theme: THEME, fontFamily: "'Ubuntu Mono', 'DejaVu Sans Mono', 'Liberation Mono', Menlo, Consolas, monospace", fontSize: 15, lineHeight: 1.12,
    cursorBlink: true, scrollback: 5000, allowProposedApi: false, convertEol: false });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(termBox);
  const refit = () => { try { fit.fit(); } catch { /* hidden */ } session?.resize(term.cols, term.rows); };
  window.addEventListener('resize', refit);
  setTimeout(refit, 0);

  let agent = null, token = null, session = null, line = null;   // line: local line editing when the agent has no TTY (pipe backend)
  const setStatus = (state, text) => { status.dataset.state = state; status.lastChild.textContent = text; };
  const button = (label, fn, primary) => h('button', { type: 'button', class: `ubu-choice${primary ? ' is-primary' : ''}`, on: { click: fn } }, `[ ${label} ]`);
  const screen = (heading, ...body) => {
    overlay.replaceChildren(h('section', { class: 'ubu-card' }, h('h1', {}, heading), h('div', { class: 'ubu-card-body' }, ...body)));
    overlay.hidden = false;
    overlay.querySelector('.is-primary, button')?.focus();
  };
  const hideScreen = () => { overlay.hidden = true; overlay.replaceChildren(); term.focus(); };
  const setActions = (...nodes) => actions.replaceChildren(...nodes);

  async function find() {
    setStatus('busy', 'Buscando tu equipo…');
    screen('Ubuntu Server en tu equipo', h('p', {}, 'Buscando la terminal local de Hashcod en este equipo…'));
    agent = await detectAgent();
    if (!agent) return setup();
    connect();
  }

  function setup() {
    setStatus('off', 'Terminal local no encontrada');
    const cmd = (text) => h('code', { class: 'ubu-cmd' }, text);
    screen('Ubuntu Server en tu equipo',
      h('p', {}, 'Abre una máquina virtual ', h('b', {}, 'real'), ' de Ubuntu Server 24.04 LTS que corre en tu propio equipo con Multipass (de Canonical). Solo tú la usas; la plataforma no la ve.'),
      h('ol', { class: 'ubu-steps' },
        h('li', {}, h('b', {}, 'Instala Multipass'), ' en este equipo:', cmd(INSTALL[os]),
          h('a', { href: 'https://canonical.com/multipass/install', target: '_blank', rel: 'noopener noreferrer' }, 'Guía de instalación de Multipass ↗')),
        h('li', {}, h('b', {}, 'Abre la terminal local de Hashcod'), os === 'windows' ? ' pegando esto en una ventana de PowerShell (déjala abierta):' : ' pegando esto en una Terminal (déjala abierta):', cmd(AGENT[os]),
          h('span', { class: 'ubu-hint' }, 'Instala Node.js si falta y la terminal local; la próxima vez basta con volver a pegarlo.')),
        h('li', {}, 'Vuelve aquí y pulsa «Buscar de nuevo». Tu equipo te preguntará si permites la conexión: responde ', h('b', {}, 's'), '.')),
      h('p', { class: 'ubu-note' }, 'Si el navegador pregunta por «acceso a la red local», acéptalo: es para hablar con la terminal de tu propio equipo (127.0.0.1).'),
      h('div', { class: 'ubu-choices' }, button('Buscar de nuevo', find, true), button('Cerrar', close)));
  }

  async function connect() {
    setStatus('busy', 'Esperando tu aprobación…');
    screen('Aprueba la conexión en tu equipo',
      h('p', {}, 'En la ventana de la terminal local de Hashcod verás: ', h('i', {}, '«¿Permitir que … abra una terminal en ESTE equipo?»'), '. Escribe ', h('b', {}, 's'), ' y pulsa Intro.'),
      h('p', { class: 'ubu-note' }, 'Así ningún otro sitio puede usar tu equipo: solo esta página y solo con tu permiso.'));
    try { ({ token } = await pairAgent(agent.base)); }
    catch (e) {
      setStatus('off', 'Conexión no aprobada');
      const why = { denied: 'Rechazaste la conexión en tu equipo.', recently_denied: 'Tu equipo respondió que no hace un momento. Espera 30 segundos, pulsa «Intentar de nuevo» y, cuando la ventana de la terminal pregunte, escribe s y pulsa Intro.', approval_pending: 'Ya hay una pregunta abierta en tu equipo: respóndela.', origin_not_allowed: 'La terminal local no permite este sitio.' }[e.code] || 'No se pudo hablar con la terminal local.';
      return screen('No se pudo conectar', h('p', {}, why), h('div', { class: 'ubu-choices' }, button('Intentar de nuevo', connect, true), button('Cerrar', close)));
    }
    open();
  }

  function open(resume = (() => { try { return sessionStorage.getItem(SESSION_KEY); } catch { return null; } })()) {
    setStatus('busy', resume ? 'Recuperando la sesión…' : 'Arrancando Ubuntu…');
    hideScreen();
    let fresh = !resume, gotReady = false;
    const mine = session = openSession(agent.base, token, { cols: term.cols, rows: term.rows, persist: true, session: resume || undefined,
      onReady: (backend, info) => {
        gotReady = true;
        line = backend === 'pty' ? null : '';
        term.options.convertEol = backend !== 'pty';
        try { sessionStorage.setItem(SESSION_KEY, info.session || ''); } catch { /* storage blocked */ }
        title.textContent = `ubuntu@${INSTANCE}: ~`;
        setStatus('on', backend === 'pty' ? 'Conectado · tu equipo' : 'Conectado · sin TTY');
        setActions(h('button', { type: 'button', class: 'ubu-panel-action', on: { click: shutdown } }, 'Apagar Ubuntu'));
        if (fresh) {
          term.write('\x1b[1;38;5;208mHashcod · Ubuntu Server 24.04 LTS\x1b[0m \x1b[2men tu equipo, con Multipass\x1b[0m\r\n');
          term.write('\x1b[2mLa primera vez se descarga la imagen de Ubuntu (unos minutos). Las siguientes, arranca en segundos.\x1b[0m\r\n\r\n');
          session.send(line === null ? launchCommand(os) : launchCommand(os).replace(/\r?\n?$/, os === 'windows' ? '\r\n' : '\n'));
        }
        term.focus();
      },
      onOutput: (text) => term.write(text),
      onExit: () => session === mine && ended(),
      onClose: (code) => {
        if (code === 4404 && !gotReady) { try { sessionStorage.removeItem(SESSION_KEY); } catch { /* blocked */ } return open(null); }   // that session is gone: a new one
        if (session !== mine) return;
        if (gotReady && code === 1000) return ended();                                      // the shell ended (Apagar, or exit)
        if (gotReady) session = null, setActions();                                         // dropped: the shell keeps running; Reconectar resumes it
        if (code !== 1000) { setStatus('off', 'Sin conexión'); screen('Se perdió la conexión', h('p', {}, 'La terminal local de tu equipo no respondió.'), h('div', { class: 'ubu-choices' }, button('Reconectar', find, true), button('Cerrar', close))); }
      } });
  }

  function ended() {
    try { sessionStorage.removeItem(SESSION_KEY); } catch { /* blocked */ }
    session = null; setActions();
    setStatus('off', 'Sesión terminada');
    screen('La sesión terminó', h('p', {}, 'Ubuntu sigue encendido en tu equipo hasta que lo apagues. Puedes volver a entrar cuando quieras.'),
      h('div', { class: 'ubu-choices' }, button('Volver a entrar', () => open(null), true), button('Cerrar', close)));
  }

  function shutdown() {
    if (!session) return;
    const s = session;
    setStatus('busy', 'Apagando Ubuntu…');
    // leave the VM's console, then stop the VM from the user's own shell, then end that shell
    s.send('exit' + (os === 'windows' ? '\r' : '\n'));
    setTimeout(() => s.send(`multipass stop ${INSTANCE}` + (os === 'windows' ? '\r' : '\n')), 900);
    setTimeout(() => { s.end(); }, 6000);
  }

  // Without a TTY (agent running without node-pty) nothing echoes or edits the line: do it here and send whole lines.
  term.onData((d) => {
    if (!session) return;
    if (line === null) return session.send(d);
    for (const ch of d) {
      if (ch === '\r' || ch === '\n') { term.write('\r\n'); session.send(line + (os === 'windows' ? '\r\n' : '\n')); line = ''; }
      else if (ch === '\x7f' || ch === '\b') { if (line) { line = line.slice(0, -1); term.write('\b \b'); } }
      else if (ch === '\x03') { term.write('^C\r\n'); line = ''; session.send('\x03'); }
      else if (ch >= ' ') { line += ch; term.write(ch); }
    }
  });
  find();
}

if (typeof document !== 'undefined' && document.getElementById('app')) start();
