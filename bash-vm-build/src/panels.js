// Side panels: bash-it catalog, the user's commands (composure), files and the theme. All of them act on the VM through the shell or the 9p share.
import { makeTar, parseTar } from './tar.js';
import { kvSet, kvGet } from './vm.js';

const COMPOSURE = '/data/composure', NAME = /^[a-z][a-z0-9_-]{0,39}$/;
const KINDS = [['alias', 'Aliases'], ['plugin', 'Plugins'], ['completion', 'Autocompletado'], ['theme', 'Temas']];
const q = s => `'${String(s).replace(/'/g, `'\\''`)}'`;

export function mountPanels({ vm, term, assets, esc, focusTerm, isIdle }) {
  const catalog = assets.catalog, panel = document.getElementById('panel'), body = document.getElementById('panel-body'), title = document.getElementById('panel-title');
  const state = { open: null, kind: 'plugin', filter: '', enabled: new Set(), commands: [], theme: '', editing: null, notice: '' };
  const toast = text => { state.notice = text; render(); setTimeout(() => { if (state.notice === text) { state.notice = ''; render(); } }, 5000); };
  // actions typed into the shell wait for the current command to finish (the shell reports the prompt with OSC 133)
  const needIdle = () => new Promise(resolve => {
    if (isIdle()) { resolve(true); return; }
    toast('Esperando a que termine el comando en curso…');
    const done = ok => { window.removeEventListener('hb:prompt', onPrompt); clearTimeout(timer); resolve(ok); };
    const onPrompt = () => setTimeout(() => done(true), 50), timer = setTimeout(() => done(false), 120000);
    window.addEventListener('hb:prompt', onPrompt);
  });
  const download = (name, data, type = 'application/octet-stream') => { const url = URL.createObjectURL(new Blob([data], { type })), a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); };

  async function refresh() {
    const [enabled, commands, theme] = await Promise.all([vm.text('/enabled.txt'), vm.text('/commands.txt'), vm.text('/data/theme')]);
    state.enabled = new Set(enabled.split('\n').map(l => l.trim()).filter(Boolean).map(f => { const m = f.match(/^\d+---(.+?)\.(plugin|aliases|completion)\.bash$/); return m ? `${m[2] === 'aliases' ? 'alias' : m[2]}:${m[1]}` : ''; }).filter(Boolean));
    state.commands = commands.split('\n').map(l => l.trim()).filter(l => l.endsWith('.inc')).map(l => l.slice(0, -4)).sort();
    state.theme = theme.trim();
    if (state.open) render();
  }
  window.addEventListener('hb:prompt', () => setTimeout(refresh, 400));

  function open(which) { state.open = state.open === which ? null : which; state.editing = null; panel.hidden = !state.open; document.querySelectorAll('.hb-side [data-panel]').forEach(b => b.classList.toggle('active', b.dataset.panel === state.open)); if (state.open) { refresh(); render(); } else focusTerm(); window.dispatchEvent(new Event('resize')); }
  document.querySelectorAll('.hb-side [data-panel]').forEach(b => b.addEventListener('click', () => open(b.dataset.panel)));
  document.getElementById('panel-close').addEventListener('click', () => open(state.open));

  /* ---------- catalog ---------- */
  async function toggleComponent(kind, name, on) {
    if (!await needIdle()) return;
    if (kind === 'theme') {
      vm.write('/data/theme', name).then(() => { vm.run('source ~/.bashrc'); state.theme = name; render(); focusTerm(); });
      return;
    }
    vm.run(`bash-it ${on ? 'enable' : 'disable'} ${kind} ${q(name)} && source ~/.bashrc`);
    toast(`${on ? 'Activando' : 'Desactivando'} ${name}…`); focusTerm();
  }
  function renderCatalog() {
    const rows = (catalog[state.kind] || []).filter(c => !state.filter || (c.name + ' ' + c.about).toLowerCase().includes(state.filter));
    return `<div class="hb-tabs">${KINDS.map(([k, label]) => `<button data-kind="${k}" class="${k === state.kind ? 'on' : ''}">${label} <i>${(catalog[k] || []).length}</i></button>`).join('')}</div>
      <input class="hb-input" id="filter" type="search" placeholder="Buscar en bash-it…" value="${esc(state.filter)}" autocomplete="off">
      <ul class="hb-list">${rows.map(c => { const on = state.kind === 'theme' ? c.name === (state.theme || 'bobby') : state.enabled.has(`${state.kind}:${c.name}`);
        return `<li><div><b>${esc(c.name)}</b>${c.about ? `<span>${esc(c.about)}</span>` : ''}</div><button class="hb-switch ${on ? 'on' : ''}" data-name="${esc(c.name)}" aria-pressed="${on}">${state.kind === 'theme' ? (on ? 'En uso' : 'Usar') : on ? 'Activo' : 'Activar'}</button></li>`; }).join('') || '<li class="empty">Sin resultados</li>'}</ul>`;
  }

  /* ---------- commands (composure) ---------- */
  const compose = ({ name, about, params, body }) => `${name} () {\n  author ''\n  about ${q(about || '')}\n  param ${q(params || '')}\n  example ${q(name)}\n  group 'custom'\n${String(body || '').split('\n').map(l => `  ${l}`).join('\n')}\n}\n`;
  async function saveCommand(path, text, name) {
    await vm.write(path, text);
    if (!await needIdle()) { toast('Guardado. Para cargarlo escribe «source ~/.bashrc» cuando el shell esté libre.'); return; }
    vm.run(`source /mnt/hv/data/composure/${name}.inc`);
    setTimeout(refresh, 1500); focusTerm();
  }
  function renderCommands() {
    if (state.editing) {
      const e = state.editing;
      return `<button class="hb-link" id="cmd-back">← Mis comandos</button>
        ${e.raw ? `<p class="hb-note">Editando <code>${esc(e.name)}</code> (texto completo de la función).</p><textarea class="hb-code" id="cmd-raw" rows="16" spellcheck="false">${esc(e.raw)}</textarea>`
          : `<label>Nombre<input class="hb-input" id="cmd-name" value="${esc(e.name)}" placeholder="mi-comando" autocomplete="off"></label>
             <label>Descripción<input class="hb-input" id="cmd-about" value="${esc(e.about)}" placeholder="Qué hace"></label>
             <label>Código (Bash)<textarea class="hb-code" id="cmd-body" rows="10" spellcheck="false" placeholder="echo &quot;hola $1&quot;">${esc(e.body)}</textarea></label>`}
        <div class="hb-row"><button class="hb-btn primary" id="cmd-save">Guardar y cargar</button></div>
        <p class="hb-note">El comando queda guardado en este navegador y funciona al instante en la terminal. Con <code>draft</code>, <code>revise</code> y <code>write</code> también puedes crearlos desde la terminal.</p>`;
    }
    return `<div class="hb-row"><button class="hb-btn primary" id="cmd-new">Nuevo comando</button><button class="hb-btn" id="cmd-import">Importar</button><button class="hb-btn" id="cmd-export">Exportar</button></div>
      <ul class="hb-list">${state.commands.map(c => `<li><div><b>${esc(c)}</b></div><span class="hb-actions"><button data-act="run" data-name="${esc(c)}">Ver</button><button data-act="edit" data-name="${esc(c)}">Editar</button><button data-act="del" data-name="${esc(c)}">Borrar</button></span></li>`).join('') || '<li class="empty">Aún no has creado comandos.</li>'}</ul>
      <p class="hb-note">Se crean con composure (de bash-it): <code>draft nombre</code> guarda el último comando como borrador, <code>write nombre</code> lo hace permanente y <code>glossary</code> los lista.</p>`;
  }

  /* ---------- files ---------- */
  async function importFiles(list, intoComposure) {
    for (const file of list) {
      if (file.size > 20 * 1048576) { toast(`${file.name} supera 20 MB.`); continue; }
      const safe = file.name.replace(/[^\w.\- ]+/g, '_').slice(0, 80) || 'archivo';
      if (intoComposure) {
        const name = safe.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[^a-z]+/, 'c-').slice(0, 40);
        await vm.write(`${COMPOSURE}/${name}.inc`, new Uint8Array(await file.arrayBuffer()));
        if (await needIdle()) vm.run(`source /mnt/hv/data/composure/${name}.inc`);
      } else await vm.write(`/inbox/${safe}`, new Uint8Array(await file.arrayBuffer()));
    }
    if (!intoComposure) { if (await needIdle()) vm.run('mkdir -p /workspace && cp -r /mnt/hv/inbox/. /workspace/ && rm -rf /mnt/hv/inbox/* && ls /workspace'); }
    setTimeout(refresh, 1500); focusTerm();
  }
  function pick(accept, multiple, cb) { const input = document.createElement('input'); input.type = 'file'; input.accept = accept; input.multiple = multiple; input.onchange = () => cb([...input.files]); input.click(); }
  async function exportWorkspace() {
    if (!await needIdle()) return;
    const name = `out/workspace-${Date.now()}.tgz`;
    vm.run(`tar czf /mnt/hv/${name} -C /workspace . && echo "Listo: ${name}"`);
    for (let i = 0; i < 60; i++) { await new Promise(r => setTimeout(r, 1000)); const a = await vm.read('/' + name); if (a?.length) { await new Promise(r => setTimeout(r, 800)); const b = await vm.read('/' + name); download('workspace.tgz', b || a, 'application/gzip'); vm.run(`rm -f /mnt/hv/${name}`); return; } }
    toast('No se pudo preparar la descarga.');
  }
  /* ---------- folders of the user's computer (File System Access API; a file picker as fallback) ---------- */
  const SKIP_DIRS = new Set(['node_modules', '.git', '.hg', '.svn', '__pycache__']), MAX_FILES = 3000, MAX_BYTES = 80 * 1048576;
  async function readFolder() {
    const entries = []; let bytes = 0, skipped = 0, name = 'carpeta';
    const add = async (path, file) => { if (entries.length >= MAX_FILES || bytes + file.size > MAX_BYTES) { skipped += 1; return; } entries.push({ path, data: new Uint8Array(await file.arrayBuffer()) }); bytes += file.size; };
    if (window.showDirectoryPicker) {
      const root = await window.showDirectoryPicker({ mode: 'read' }); name = root.name;
      const walk = async (dir, prefix) => { for await (const [entry, handle] of dir.entries()) { if (handle.kind === 'directory') { if (SKIP_DIRS.has(entry)) { skipped += 1; continue; } await walk(handle, `${prefix}${entry}/`); } else await add(`${prefix}${entry}`, await handle.getFile()); } };
      await walk(root, '');
    } else {
      const files = await new Promise(resolve => { const input = document.createElement('input'); input.type = 'file'; input.multiple = true; input.webkitdirectory = true; input.onchange = () => resolve([...input.files]); input.oncancel = () => resolve([]); input.click(); });
      if (!files.length) return null;
      name = (files[0].webkitRelativePath || '').split('/')[0] || name;
      for (const file of files) { const rel = (file.webkitRelativePath || file.name).split('/').slice(1); if (rel.some(p => SKIP_DIRS.has(p))) { skipped += 1; continue; } await add(rel.join('/'), file); }
    }
    return { name, entries, skipped, bytes };
  }
  async function importFolder() {
    let folder;
    try { folder = await readFolder(); } catch (e) { if (e?.name !== 'AbortError') toast('No se pudo leer la carpeta.'); return; }
    if (!folder) return;
    if (!folder.entries.length) { toast('La carpeta está vacía o supera los límites.'); return; }
    const safe = folder.name.replace(/[^\w.\- ]+/g, '_').slice(0, 60) || 'carpeta';
    const { tar, skipped } = makeTar(folder.entries.map(e => ({ path: `${safe}/${e.path}`, data: e.data })));
    if (!await needIdle()) return;
    await vm.write('/inbox/folder.tar', tar);
    vm.run(`tar xf /mnt/hv/inbox/folder.tar -C /workspace && rm -f /mnt/hv/inbox/folder.tar && echo "Importados ${folder.entries.length - skipped.length} archivos en /workspace/${safe}" && cd /workspace/${q(safe).slice(1, -1)}`);
    toast(`Importando ${folder.entries.length} archivos${folder.skipped + skipped.length ? ` (${folder.skipped + skipped.length} omitidos: carpetas de dependencias, rutas largas o límite de ${MAX_FILES} archivos / 80 MB)` : ''}…`);
    setTimeout(refresh, 2000); focusTerm();
  }
  async function exportFolder() {
    if (!window.showDirectoryPicker) { toast('Tu navegador no permite escribir en carpetas: se descargará un .tgz.'); return exportWorkspace(); }
    let root;
    try { root = await window.showDirectoryPicker({ mode: 'readwrite' }); } catch (e) { if (e?.name !== 'AbortError') toast('No se pudo abrir la carpeta.'); return; }
    if (!confirm(`Se copiará /workspace dentro de «${root.name}». Los archivos con el mismo nombre se sobrescribirán. ¿Continuar?`)) return;
    if (!await needIdle()) return;
    const name = `out/ws-${Date.now()}.tar`;
    vm.run(`tar cf /mnt/hv/${name} -C /workspace . && echo "Preparado para copiar a tu carpeta"`);
    let bytes = null;
    for (let i = 0; i < 90 && !bytes; i++) { await new Promise(r => setTimeout(r, 1000)); const a = await vm.read('/' + name); if (a?.length) { await new Promise(r => setTimeout(r, 800)); bytes = await vm.read('/' + name) || a; } }
    if (!bytes) { toast('No se pudo preparar la copia.'); return; }
    vm.run(`rm -f /mnt/hv/${name}`);
    let written = 0;
    for (const entry of parseTar(bytes)) {
      const parts = entry.path.split('/').filter(p => p && p !== '.' && p !== '..'); if (!parts.length) continue;
      let dir = root;
      for (const part of entry.dir ? parts : parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
      if (entry.dir) continue;
      const handle = await dir.getFileHandle(parts[parts.length - 1], { create: true }), out = await handle.createWritable();
      await out.write(entry.data); await out.close(); written += 1;
    }
    toast(`Copiados ${written} archivos a «${root.name}».`);
  }
  async function exportCommands() {
    if (!state.commands.length) { toast('No hay comandos que exportar.'); return; }
    let all = '#!/usr/bin/env bash\n# Mis comandos de Hashcod Bash (formato composure de bash-it)\n\n';
    for (const c of state.commands) all += `${await vm.text(`${COMPOSURE}/${c}.inc`)}\n`;
    download('mis-comandos.bash', all, 'text/plain');
  }
  function renderFiles() {
    return `<h4>Tu ordenador</h4>
      <div class="hb-row"><button class="hb-btn primary" id="f-folder-in">Importar una carpeta de mi equipo</button><button class="hb-btn" id="f-folder-out">Copiar /workspace a una carpeta</button></div>
      <p class="hb-note">Tú eliges la carpeta y el navegador te pide permiso; la terminal solo ve lo que importes. Se omiten <code>node_modules</code> y <code>.git</code> (máx. 3000 archivos / 80 MB). Para copiar de vuelta se necesita Chrome o Edge; en otros navegadores se descarga un .tgz.</p>
      <h4>Archivos sueltos</h4>
      <div class="hb-row"><button class="hb-btn" id="f-import">Importar archivos a /workspace</button><button class="hb-btn" id="f-export">Descargar /workspace (.tgz)</button></div>
      <p class="hb-note">/workspace es la carpeta de trabajo de la terminal; vive en este navegador y se conserva al cerrar la pestaña. Nada se envía a la plataforma.</p>
      <h4>Exportar tu configuración</h4><div class="hb-row"><button class="hb-btn" id="f-bashrc">Descargar .bashrc</button></div>
      <p class="hb-note">Para usar bash-it en tu propio equipo: <code>git clone https://github.com/Bash-it/bash-it.git ~/.bash_it &amp;&amp; ~/.bash_it/install.sh</code> y carga «Mis comandos» exportados.</p>`;
  }

  /* ---------- settings: memory and the optional development pack (applied on restart) ---------- */
  function renderSettings() {
    const cur = window.__hbSettings || {}, mem = cur.memoryMb || 256;
    return `<label>Memoria de la máquina<select class="hb-input" id="set-mem">${[256, 512, 1024].map(m => `<option value="${m}" ${m === mem ? 'selected' : ''}>${m} MB${m === 256 ? ' (predeterminado)' : ''}</option>`).join('')}</select></label>
      <label class="hb-check"><input type="checkbox" id="set-dev" ${cur.devpack ? 'checked' : ''}> Paquete de desarrollo: Python 3, make y un compilador de C (tcc) · descarga ≈ 13 MB, requiere al menos 512 MB</label>
      <div class="hb-row"><button class="hb-btn primary" id="set-save">Guardar y reiniciar la terminal</button></div>
      <p class="hb-note">Más memoria permite proyectos y programas más grandes, pero usa más RAM de tu equipo. Tus archivos y comandos se conservan al reiniciar. La máquina sigue sin conexión de red: lo que necesites, impórtalo desde tu equipo.</p>
      <p class="hb-note">Rendimiento: es un emulador, así que va varias veces más lento que un Bash nativo. La primera visita guarda un «arranque rápido» (≈ 40 MB en este navegador) para abrir en pocos segundos las siguientes veces.</p>`;
  }
  function render() {
    title.textContent = { catalog: 'bash-it', commands: 'Mis comandos', files: 'Archivos y exportar', settings: 'Ajustes' }[state.open] || '';
    body.innerHTML = (state.notice ? `<div class="hb-toast" role="status">${esc(state.notice)}</div>` : '') + (state.open === 'catalog' ? renderCatalog() : state.open === 'commands' ? renderCommands() : state.open === 'files' ? renderFiles() : state.open === 'settings' ? renderSettings() : '');
    bind();
  }
  function bind() {
    const on = (sel, fn) => body.querySelectorAll(sel).forEach(el => el.addEventListener('click', () => fn(el)));
    on('[data-kind]', el => { state.kind = el.dataset.kind; render(); });
    const filter = body.querySelector('#filter'); if (filter) filter.addEventListener('input', () => { state.filter = filter.value.toLowerCase(); const pos = filter.selectionStart; render(); const f = body.querySelector('#filter'); f.focus(); f.setSelectionRange(pos, pos); });
    on('.hb-switch', el => toggleComponent(state.kind, el.dataset.name, el.getAttribute('aria-pressed') !== 'true'));
    on('#cmd-new', () => { state.editing = { name: '', about: '', body: '' }; render(); });
    on('#cmd-back', () => { state.editing = null; render(); });
    on('#cmd-import', () => pick('.bash,.sh,.inc,text/plain', true, f => importFiles(f, true)));
    on('#cmd-export', exportCommands);
    on('[data-act]', async el => {
      const name = el.dataset.name, act = el.dataset.act;
      if (act === 'edit') state.editing = { name, raw: await vm.text(`${COMPOSURE}/${name}.inc`) }, render();
      else if (act === 'run') { if (await needIdle()) { vm.run(`reference ${name}`); focusTerm(); } }
      else if (act === 'del' && confirm(`¿Borrar el comando «${name}»?`) && await needIdle()) { vm.run(`unset -f ${name}; rm -f /mnt/hv/data/composure/${name}.inc`); setTimeout(refresh, 1500); focusTerm(); }
    });
    on('#cmd-save', async () => {
      const e = state.editing;
      if (e.raw !== undefined) { const text = body.querySelector('#cmd-raw').value; await saveCommand(`${COMPOSURE}/${e.name}.inc`, text.endsWith('\n') ? text : text + '\n', e.name); }
      else {
        const name = body.querySelector('#cmd-name').value.trim(), bodyText = body.querySelector('#cmd-body').value;
        if (!NAME.test(name)) { toast('El nombre debe empezar por una letra minúscula y usar solo a-z, 0-9, - o _ (máx. 40).'); return; }
        if (!bodyText.trim()) { toast('Escribe el código del comando.'); return; }
        await saveCommand(`${COMPOSURE}/${name}.inc`, compose({ name, about: body.querySelector('#cmd-about').value.trim(), params: '', body: bodyText }), name);
      }
      state.editing = null; setTimeout(refresh, 1500); render();
    });
    on('#set-save', async () => {
      let memoryMb = Number(body.querySelector('#set-mem').value); const devpack = body.querySelector('#set-dev').checked;
      if (devpack && memoryMb < 512) memoryMb = 512;
      await kvSet('settings', { memoryMb, devpack }); location.reload();
    });
    on('#f-folder-in', importFolder);
    on('#f-folder-out', exportFolder);
    on('#f-import', () => pick('', true, f => importFiles(f, false)));
    on('#f-export', exportWorkspace);
    on('#f-bashrc', async () => { download('.bashrc', `# Hashcod Bash: configuración de bash-it\nexport BASH_IT="$HOME/.bash_it"\nexport BASH_IT_THEME='${(state.theme || 'bobby').replace(/[^\w-]/g, '')}'\nsource "$BASH_IT/bash_it.sh"\n# bash-it enable plugin base history alias-completion; bash-it enable alias general; bash-it enable completion git system\n`, 'text/plain'); });
  }
  refresh();
}
