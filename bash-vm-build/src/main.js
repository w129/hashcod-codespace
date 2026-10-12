// Hashcod Bash: a real Bash 5 + bash-it in a Linux VM that lives in this browser tab (see vm.js). Warp-style frame around an xterm.js terminal,
// plus panels for the bash-it catalog, the user's own commands (composure: draft / write / …), files and settings.
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { startVm, kvClear, kvGet } from './vm.js';
import { mountPanels } from './panels.js';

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

term.onData(data => { if (!vm) return; if (data.includes('\r')) { busy = true; lastEnter = Date.now(); } vm.send(data); });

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
new ResizeObserver(() => { fit.fit(); clearTimeout(resizeTimer); resizeTimer = setTimeout(() => syncSize(false), 400); }).observe($('term'));

async function boot() {
  try {
    setLoading('Descargando Linux…', 0);
    const settings = (await kvGet('settings').catch(() => null)) || {};
    window.__hbSettings = settings;
    vm = await startVm(assets, {
      memoryMb: [256, 512, 1024].includes(settings.memoryMb) ? settings.memoryMb : 256, devpack: !!settings.devpack,
      onOutput: bytes => term.write(bytes),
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

boot();
