// Hashcod Bash: a real Bash 5 + bash-it in a Linux VM that lives in this browser tab (see vm.js). Warp-style frame around an xterm.js terminal,
// plus panels for the bash-it catalog, the user's own commands (composure: draft / write / …), files and settings.
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { startVm, kvClear, kvGet } from './vm.js';
import { mountPanels } from './panels.js';
import { detectAgent, pairAgent, openSession } from './local-agent.js';

const assets = __ASSETS__;
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const term = new Terminal({
  fontFamily: "'JetBrains Mono','Geist Mono','IBM Plex Mono',ui-monospace,Menlo,Consolas,monospace", fontSize: 14, lineHeight: 1.2, cursorBlink: true, scrollback: 5000,
  allowProposedApi: true, theme: { background: '#000000', foreground: '#e6e6e6', cursor: '#ffffff', selectionBackground: '#3a3f4b' },
});
const fit = new FitAddon();
term.loadAddon(fit);
term.open($('term'));
fit.fit();

let vm = null, busy = false, lastEnter = 0, ready = false;
let mode = 'vm', local = null, localSessionId = '';                 // 'vm' = Linux in this browser (default) · 'local' = real shell on this machine through the opt-in local agent
const setStatus = text => { $('status-left').textContent = text; };
const setLoading = (text, ratio) => { $('boot-text').textContent = text; $('boot-bar').style.width = `${Math.round((ratio || 0) * 100)}%`; };

// OSC 133;D;<exit code>: the guest's PROMPT_COMMAND reports the end of every command (the shell is idle again)
term.parser.registerOscHandler(133, data => {
  if (data === 'R') { vm.finishRestore(); busy = false; $('boot').hidden = true; syncSize(true); return true; }   // the saved files are back
  if (!data.startsWith('D')) return true;
  const code = data.split(';')[1] ?? '0', ms = lastEnter ? Date.now() - lastEnter : 0;
  const first = !ready; busy = false;
  if (first) { ready = true; onFirstPrompt(); }
  else $('status-right').innerHTML = `<span class="hb-dot ${code === '0' ? 'ok' : 'err'}"></span>salida ${esc(code)}${ms ? ` · ${ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1) + ' s'}` : ''}`;
  window.dispatchEvent(new CustomEvent('hb:prompt'));
  return true;
});

term.onData(data => { if (mode === 'local') { local?.send(data); return; } if (!vm) return; if (data.includes('\r')) { busy = true; lastEnter = Date.now(); } vm.send(data); });

async function onFirstPrompt() {
  $('boot-bar').style.width = '95%';
  if (!vm.fromSnapshot) { $('boot-text').textContent = 'Guardando el arranque rápido (solo la primera vez)…'; await vm.makeSnapshot(); }   // keep the booted machine for a faster next start
  $('boot-text').textContent = 'Recuperando tus archivos…';
  term.focus();
  await vm.restoreUserState();
  if (!vm.restoring) { $('boot').hidden = true; syncSize(true); }
}

function syncSize(force) {
  fit.fit();
  if (!vm || !ready || vm.restoring || (busy && !force)) return;
  vm.send(` stty cols ${term.cols} rows ${term.rows}; clear\n`);    // the serial line has no window size: tell the shell
}
let resizeTimer = 0;
new ResizeObserver(() => { fit.fit(); if (mode === 'local') local?.resize(term.cols, term.rows); clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (mode === 'vm') syncSize(false); }, 400); }).observe($('term'));

async function boot() {
  try {
    setLoading('Descargando Linux…', 0);
    const settings = (await kvGet('settings').catch(() => null)) || {};
    window.__hbSettings = settings;
    vm = await startVm(assets, {
      memoryMb: [256, 512, 1024].includes(settings.memoryMb) ? settings.memoryMb : 256, devpack: !!settings.devpack,
      onOutput: bytes => { if (mode === 'vm') term.write(bytes); },
      onProgress: (loaded, total) => setLoading(`Descargando Linux… ${(loaded / 1048576).toFixed(0)} MB`, total ? loaded / total * .6 : .3),
    });
    setLoading('Arrancando Bash…', .7);
    let p = .7; const tick = setInterval(() => { p = Math.min(.97, p + .01); $('boot-bar').style.width = `${Math.round(p * 100)}%`; if (ready) clearInterval(tick); }, 400);
    $('status-left').textContent = 'Bash 5 · bash-it · Linux en tu navegador';
    mountPanels({ vm, term, assets, esc, focusTerm: () => term.focus(), isIdle: () => ready && !busy });
    window.addEventListener('pagehide', () => { vm.saveNow().catch(() => {}); });
  } catch (error) {
    $('boot-text').textContent = error.message || 'No se pudo iniciar la terminal.';
    $('boot-bar').style.width = '0';
    $('boot').classList.add('failed');
  }
}

$('btn-reset').addEventListener('click', async () => {
  if (!confirm('¿Borrar todo lo guardado de esta terminal (archivos, comandos y configuración) en este navegador?')) return;
  vm?.dispose?.(); vm?.stop(); await kvClear(); location.reload();
});
$('btn-help').addEventListener('click', () => { term.focus(); vm?.run('bash-it help 2>/dev/null | head -40; echo; echo "Atajos: draft NOMBRE, revise NOMBRE, write NOMBRE (crear comandos) · glossary (listarlos)"'); });

// ---- Optional: a real shell on the user's own machine (local agent). The browser VM above is untouched and stays the default.
const dlg = $('local-dlg'), localMsg = (text, ok) => { $('local-msg').textContent = text; $('local-msg').className = ok ? 'ok' : ''; };
function backToVm(note) {
  const was = mode; mode = 'vm'; local = null;
  $('btn-local').textContent = 'Terminal: navegador'; $('btn-local').classList.remove('is-local'); $('btn-local-end').hidden = true;
  $('top-note').textContent = 'Bash real · todo se ejecuta en tu navegador';
  if (was === 'local') { term.reset(); if (vm && ready) { vm.send('\n'); syncSize(true); } if (note) setStatus(note); }
}
const SESSION_KEY = 'hb:local-session';           // per tab (sessionStorage): the id alone is useless without the paired token of this site
const savedSession = () => { try { return sessionStorage.getItem(SESSION_KEY) || ''; } catch { return ''; } };
const saveSession = id => { try { if (id) sessionStorage.setItem(SESSION_KEY, id); else sessionStorage.removeItem(SESSION_KEY); } catch { /* storage blocked */ } };
$('btn-local').addEventListener('click', () => {
  if (mode === 'local') { local?.close(); backToVm('Terminal del navegador (tu shell local sigue corriendo)'); return; }   // detach: it keeps running
  localMsg(savedSession() ? 'Hay una sesión local anterior: se recuperará si sigue viva.' : ''); $('local-go').disabled = false; dlg.showModal();
});
$('btn-local-end').addEventListener('click', () => {
  if (!confirm('¿Terminar el shell local? Se detendrán también los procesos que dejó corriendo.')) return;
  local?.end(); saveSession(''); localSessionId = '';
});
$('local-cancel').addEventListener('click', () => dlg.close());
$('local-go').addEventListener('click', async () => {
  $('local-go').disabled = true;
  try {
    localMsg('Buscando el agente local…');
    const agent = await detectAgent();
    if (!agent) { localMsg('No encuentro el agente. Comprueba que lo ejecutaste (node agent.js) y que el navegador permite a este sitio acceder a tu red local (te muestra un aviso: acéptalo); luego vuelve a intentarlo.'); return; }
    localMsg('Aprueba la conexión en la ventana donde ejecutas el agente…');
    const { token } = await pairAgent(agent.base);
    let resumeId = savedSession(), retriedFresh = false;
    const connect = () => { local = openSession(agent.base, token, {
      cols: term.cols, rows: term.rows, persist: true, session: resumeId || undefined,
      onReady: (backend, info) => {
        localSessionId = info.session || ''; saveSession(localSessionId);
        mode = 'local'; term.reset(); dlg.close(); term.focus(); $('btn-local-end').hidden = false;
        $('btn-local').textContent = 'Terminal: este equipo'; $('btn-local').classList.add('is-local');
        $('top-note').textContent = backend === 'pty' ? 'Shell REAL en tu equipo (tus permisos)' : 'Shell REAL en tu equipo, sin TTY (instala node-pty para colores y edición de línea)';
        setStatus('Conectado al agente local');
      },
      onOutput: (text, replay) => { if (mode !== 'local') return; if (replay) term.reset(); term.write(text); },    // on resume the agent replays the recent history
      onExit: () => { saveSession(''); localSessionId = ''; setStatus('El shell local terminó'); },
      onClose: code => {
        if (code === 4404 && resumeId && !retriedFresh) { resumeId = ''; retriedFresh = true; saveSession(''); connect(); return; }   // the old session is gone: start a new one
        if (code === 4409) { backToVm('Esta sesión se abrió en otra pestaña'); $('local-go').disabled = false; return; }
        if (mode === 'local') backToVm(code === 4401 ? 'Acceso del agente revocado o vencido' : 'Conexión con el agente cerrada (tu shell local sigue corriendo si el agente sigue activo)');
        else if (!dlg.open) return; else localMsg('No se pudo abrir la sesión (código ' + code + ').');
        $('local-go').disabled = false;
      },
    }); };
    connect();
  } catch (e) {
    const texts = { denied: 'Rechazaste la conexión en tu equipo.', recently_denied: 'Rechazada hace poco: espera unos segundos.', approval_pending: 'Ya hay una aprobación pendiente en el agente.', origin_not_allowed: 'El agente no está configurado para este sitio.', network: 'No se pudo hablar con el agente (¿el navegador bloquea el acceso a la red local?).' };
    localMsg(texts[e.code] || 'No se pudo conectar con el agente.');
  } finally { if (mode !== 'local') $('local-go').disabled = false; }
});

boot();
