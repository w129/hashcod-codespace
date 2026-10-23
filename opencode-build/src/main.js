import { startVm, bashAssets } from './vm.js';
import { makeExecutor } from './exec.js';
import { makeTools } from './tools.js';
import { makeAgent } from './agent.js';
import * as storage from './storage.js';
import { webgpuAvailable, loadEngine, webllmChat } from './webllm.js';
import './app.css';

const $ = sel => document.querySelector(sel);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const el = { key: $('#key'), keyForm: $('#key-form'), keyError: $('#key-error'), keyBusy: $('#key-go'), keyIntro: $('#key-intro'), keyUseLocal: $('#key-use-local'),
  messages: $('#messages'), status: $('#status'), composer: $('#composer'), send: $('#send'),
  boot: $('#boot'), bootText: $('#boot-text'), bootBar: $('#boot-bar'), tokens: $('#hdr-tokens'),
  modelText: $('#model-text'), modelBarWrap: $('#model-bar-wrap'), modelBar: $('#model-bar'), modelNote: $('#model-note'), modelUseKey: $('#model-use-key'),
  modeBadge: $('#mode-badge'), modeSwitch: $('#mode-switch') };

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

function setModeBadge(mode) {
  el.modeBadge.textContent = mode === 'local' ? 'Local (gratis)' : 'Build';
  el.modeSwitch.textContent = mode === 'local' ? 'Usar mi clave de API' : 'Usar el modelo local gratis';
  el.modeSwitch.onclick = () => (mode === 'local' ? showKeyForm(true) : switchToLocal());
}

async function bootVm() {
  el.boot.hidden = false;
  const assets = await bashAssets();
  const executor = makeExecutor();
  const vm = await startVm(assets, {
    onOutput: executor.feed,
    onProgress: (loaded, total) => { const pct = total ? Math.min(100, Math.round((loaded / total) * 100)) : 0; el.bootBar.style.width = pct + '%'; el.bootText.textContent = `Preparando tu máquina Linux… ${pct}%`; },
  });
  executor.bind(vm);
  await executor.run('mkdir -p /workspace && cd /workspace');
  if (!vm.fromSnapshot) vm.makeSnapshot(); // same quick-start trick as Hashcod Bash: next open restores instead of booting Linux again
  return { vm, executor };
}

function toolLine(call) {
  const glyph = call.name === 'read' ? '→' : call.name === 'stack_eval' ? 'Σ' : call.name === 'ds_eval' ? '▦' : '*';
  const arg = call.input?.command || call.input?.path || call.input?.pattern || call.input?.program || call.input?.script || '';
  return `<div class="tool-line"><span class="tool-glyph">${glyph}</span><span class="tool-name">${esc(call.name)}</span>${arg ? `<span class="tool-arg">${esc(String(arg).slice(0, 120))}</span>` : ''}</div>`;
}

async function main() {
  const statusRes = await api('/api/pi-agent/status');
  if (statusRes.data.ok && statusRes.data.configured) { startApp('api'); return; }
  if (webgpuAvailable()) { startApp('local'); return; }
  showKeyForm(false); // no key, and this browser can't run the free local model either
}

function showKeyForm(canGoLocal) {
  el.key.hidden = false;
  el.keyUseLocal.hidden = !canGoLocal;
  if (!canGoLocal) el.keyIntro.textContent = 'Este navegador no soporta el modelo local gratis (WebGPU). Conecta tu propia clave de API (la misma que usas en Cuaderno de IA, Diagramas o Espacio de agentes) para que el agente piense y llame a sus herramientas.';
  el.keyUseLocal.onclick = () => { el.key.hidden = true; startApp('local'); };
  el.keyForm.onsubmit = async event => {
    event.preventDefault();
    const provider = $('#key-provider').value, model = $('#key-model').value, apiKey = $('#key-value').value.trim(), consent = $('#key-consent').checked;
    if (!apiKey || !consent) return;
    el.keyBusy.disabled = true; el.keyBusy.textContent = 'Validando…'; el.keyError.hidden = true;
    const { data } = await api('/api/pi-agent/key', { method: 'POST', body: JSON.stringify({ provider, model, apiKey, consent: true }) });
    el.keyBusy.disabled = false; el.keyBusy.textContent = 'Conectar';
    if (data.ok) { el.key.hidden = true; startApp('api'); } else { el.keyError.hidden = false; el.keyError.textContent = data.error || 'No se pudo validar la clave.'; }
  };
}

function switchToLocal() {
  if (!webgpuAvailable()) { showKeyForm(false); return; }
  startApp('local');
}

let agentRef = null, vmRef = null;

async function startApp(mode) {
  setModeBadge(mode);
  setStatus('Arrancando la máquina Linux del navegador…');
  el.composer.disabled = true; el.send.disabled = true;

  const vmWork = bootVm();
  let modelWork = Promise.resolve(null);
  if (mode === 'local') {
    el.modelText.hidden = false; el.modelBarWrap.hidden = false; el.modelNote.hidden = false;
    el.modelText.textContent = 'Cargando el modelo de IA local…';
    modelWork = loadEngine((progress, text) => {
      el.modelBar.style.width = `${Math.round((progress || 0) * 100)}%`;
      el.modelText.textContent = text || 'Cargando el modelo de IA local…';
    });
  }

  let vm, executor;
  try { ({ vm, executor } = await vmWork); } catch (e) { setStatus(null); el.bootText.textContent = String(e?.message || e); return; }
  vmRef = vm;
  try { await modelWork; } catch (e) {
    setStatus(null);
    el.modelText.textContent = String(e?.message || e);
    el.modelUseKey.hidden = false;
    el.modelUseKey.onclick = () => { el.boot.hidden = true; el.modelText.hidden = true; el.modelBarWrap.hidden = true; el.modelNote.hidden = true; el.modelUseKey.hidden = true; showKeyForm(true); };
    return;
  }
  el.boot.hidden = true; el.modelText.hidden = true; el.modelBarWrap.hidden = true; el.modelNote.hidden = true;
  setStatus(null);

  const tools = makeTools(executor, vm);
  agentRef = makeAgent({
    tools,
    chat: mode === 'local' ? body => webllmChat(body) : undefined, // undefined keeps agent.js's own default (/api/pi-agent/chat relay)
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

// Memory + Skills panel (storage.js): a plain settings dialog over whatever screen is showing (key form, boot, or chat).
function wireMemoryPanel() {
  const panel = $('#mem'), openBtn = $('#mem-open'), closeBtn = $('#mem-close');
  const tabs = document.querySelectorAll('.oc-mem-tab');
  const memText = $('#mem-text'), memSave = $('#mem-save'), memClear = $('#mem-clear');
  const skillList = $('#skill-list'), skillForm = $('#skill-form'), skillName = $('#skill-name'), skillDesc = $('#skill-desc'), skillBody = $('#skill-body');
  if (!panel || !openBtn) return;

  async function refreshMemory() { memText.value = await storage.getMemory(); }
  async function refreshSkills() {
    const skills = await storage.listSkills();
    skillList.innerHTML = skills.length ? '' : '<li class="oc-mem-hint">(sin skills guardados)</li>';
    for (const s of skills) {
      const li = document.createElement('li');
      li.innerHTML = `<span><b>${esc(s.name)}</b> — ${esc(s.description)}</span>`;
      const del = document.createElement('button');
      del.type = 'button'; del.textContent = 'Borrar'; del.addEventListener('click', async () => { await storage.deleteSkill(s.id); refreshSkills(); });
      li.appendChild(del);
      skillList.appendChild(li);
    }
  }

  openBtn.addEventListener('click', async () => { panel.hidden = false; await refreshMemory(); await refreshSkills(); });
  closeBtn?.addEventListener('click', () => { panel.hidden = true; });
  tabs.forEach(tab => tab.addEventListener('click', () => {
    tabs.forEach(t => t.setAttribute('aria-pressed', String(t === tab)));
    $('#mem-tab-memory').hidden = tab.dataset.tab !== 'memory';
    $('#mem-tab-skills').hidden = tab.dataset.tab !== 'skills';
  }));
  memSave?.addEventListener('click', async () => { await storage.setMemory(memText.value); });
  memClear?.addEventListener('click', async () => { if (confirm('¿Borrar toda la memoria guardada?')) { await storage.setMemory(''); memText.value = ''; } });
  skillForm?.addEventListener('submit', async event => {
    event.preventDefault();
    if (!skillName.value.trim()) return;
    try { await storage.saveSkill({ name: skillName.value, description: skillDesc.value, body: skillBody.value }); skillForm.reset(); await refreshSkills(); }
    catch (e) { alert(e?.message || String(e)); }
  });
}

wireMemoryPanel();
main();
