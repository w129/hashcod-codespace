import { startVm, bashAssets } from './vm.js';
import { makeExecutor } from './exec.js';
import { makeTools } from './tools.js';
import { makeAgent } from './agent.js';
import './app.css';

const $ = sel => document.querySelector(sel);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const el = { key: $('#key'), keyForm: $('#key-form'), keyError: $('#key-error'), keyBusy: $('#key-go'),
  messages: $('#messages'), status: $('#status'), composer: $('#composer'), send: $('#send'),
  boot: $('#boot'), bootText: $('#boot-text'), bootBar: $('#boot-bar'), tokens: $('#hdr-tokens') };

async function api(path, opts = {}) {
  const response = await fetch(path, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, ...opts });
  return { status: response.status, data: await response.json().catch(() => ({ ok: false })) };
}

function addMessage(role, html) {
  const div = document.createElement('div');
  div.className = `msg msg--${role}`;
  div.innerHTML = html;
  el.messages.appendChild(div);
  el.messages.scrollTop = el.messages.scrollHeight;
  return div;
}

function setStatus(text) { el.status.textContent = text || ''; el.status.hidden = !text; }

async function boot() {
  el.boot.hidden = false;
  try {
    const assets = await bashAssets();
    const executor = makeExecutor();
    const vm = await startVm(assets, {
      onOutput: executor.feed,
      onProgress: (loaded, total) => { const pct = total ? Math.min(100, Math.round((loaded / total) * 100)) : 0; el.bootBar.style.width = pct + '%'; el.bootText.textContent = `Preparando tu máquina Linux… ${pct}%`; },
    });
    executor.bind(vm);
    await executor.run('mkdir -p /workspace && cd /workspace');
    el.boot.hidden = true;
    return { vm, executor };
  } catch (e) {
    el.bootText.textContent = String(e?.message || e);
    el.bootBar.style.width = '0%';
    throw e;
  }
}

function toolLine(call) {
  const glyph = call.name === 'read' ? '→' : '*';
  const arg = call.input?.command || call.input?.path || call.input?.pattern || '';
  return `<div class="tool-line"><span class="tool-glyph">${glyph}</span><span class="tool-name">${esc(call.name)}</span>${arg ? `<span class="tool-arg">${esc(String(arg).slice(0, 120))}</span>` : ''}</div>`;
}

async function main() {
  const statusRes = await api('/api/pi-agent/status');
  if (!statusRes.data.ok || !statusRes.data.configured) { showKeyForm(); return; }
  startApp();
}

function showKeyForm() {
  el.key.hidden = false;
  el.keyForm.addEventListener('submit', async event => {
    event.preventDefault();
    const provider = $('#key-provider').value, model = $('#key-model').value, apiKey = $('#key-value').value.trim(), consent = $('#key-consent').checked;
    if (!apiKey || !consent) return;
    el.keyBusy.disabled = true; el.keyBusy.textContent = 'Validando…'; el.keyError.hidden = true;
    const { data } = await api('/api/pi-agent/key', { method: 'POST', body: JSON.stringify({ provider, model, apiKey, consent: true }) });
    el.keyBusy.disabled = false; el.keyBusy.textContent = 'Conectar';
    if (data.ok) { el.key.hidden = true; startApp(); } else { el.keyError.hidden = false; el.keyError.textContent = data.error || 'No se pudo validar la clave.'; }
  });
}

let agentRef = null;

async function startApp() {
  setStatus('Arrancando la máquina Linux del navegador…');
  let vm, executor;
  try { ({ vm, executor } = await boot()); } catch { setStatus('No se pudo arrancar la VM.'); return; }
  setStatus(null);
  const tools = makeTools(executor, vm);
  agentRef = makeAgent({
    tools,
    onStatus: text => setStatus(text ? `~ ${text}` : null),
    onToolCall: call => addMessage('tool', toolLine(call)),
    onToolResult: (call, result) => { const node = el.messages.lastElementChild; if (result.isError) node?.classList.add('tool-line--error'); },
    onText: text => addMessage('assistant', esc(text).replace(/\n/g, '<br>')),
  });
  el.composer.disabled = false;
  el.send.disabled = false;
  el.composer.focus();
}

el.send?.addEventListener('click', sendCurrent);
el.composer?.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); sendCurrent(); } });

async function sendCurrent() {
  const text = el.composer.value.trim();
  if (!text || !agentRef || el.send.disabled) return;
  el.composer.value = '';
  addMessage('user', esc(text).replace(/\n/g, '<br>'));
  el.send.disabled = true;
  try { await agentRef.send(text); }
  catch (e) { addMessage('assistant', `<span class="err">${esc(e?.message || String(e))}</span>`); }
  finally { el.send.disabled = false; el.composer.focus(); }
}

main();
