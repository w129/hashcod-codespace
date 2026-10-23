// Builds the OpenCode app to ../apps/opencode/ (served by opencode-app.php at /apps/opencode/).
//   usage: node build.mjs [outDir]
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { builtinModules } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, process.argv[2] || '../apps/opencode');
const base = process.env.OPENCODE_BASE || '/apps/opencode/';

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'assets'), { recursive: true });

// The stack-machine (Forth-like) VM: a tiny freestanding C program compiled straight to WebAssembly
// (stack-vm/build.sh, no emscripten); vm.wasm is committed alongside vm.c (same vendoring pattern as
// bash-vm-build's BIOS binaries) since the platform's own Docker build has no C toolchain.
const stackVmBytes = fs.readFileSync(path.join(here, 'stack-vm/vm.wasm'));
const stackVmHash = crypto.createHash('sha1').update(stackVmBytes).digest('hex').slice(0, 10);
const stackVmName = `vm-${stackVmHash}.wasm`;
fs.writeFileSync(path.join(out, 'assets', stackVmName), stackVmBytes);
const stackVmUrl = `${base}assets/${stackVmName}`;

// The data-structure VM: github.com/emirpasic/gods/v2 (BSD-2-Clause) compiled with GOOS=js GOARCH=wasm
// (gods-vm/build.sh); gods.wasm and its vendored Go runtime glue (wasm_exec.js) are committed alongside
// main.go, same reason as stack-vm's vm.wasm. wasm_exec.js is fetched and evaluated LAZILY by godsvm.js
// (never as an eager <script> tag): it polyfills globalThis.process, which trips a dormant
// `typeof process !== 'undefined'` Node-detection branch inside v86 (bash-vm-build's emulator, bundled into
// this same app.js) that calls `global.setImmediate` — undefined in a browser. Loading it only once the
// agent actually calls ds_eval, after v86 has long since finished checking `process` at its own module
// init, sidesteps that clash entirely instead of monkey-patching v86.
const godsVmBytes = fs.readFileSync(path.join(here, 'gods-vm/gods.wasm'));
const godsVmHash = crypto.createHash('sha1').update(godsVmBytes).digest('hex').slice(0, 10);
const godsVmName = `gods-${godsVmHash}.wasm`;
fs.writeFileSync(path.join(out, 'assets', godsVmName), godsVmBytes);
const godsVmUrl = `${base}assets/${godsVmName}`;
const wasmExecBytes = fs.readFileSync(path.join(here, 'gods-vm/wasm_exec.js'));
const wasmExecHash = crypto.createHash('sha1').update(wasmExecBytes).digest('hex').slice(0, 10);
const wasmExecName = `wasm_exec-${wasmExecHash}.js`;
fs.writeFileSync(path.join(out, 'assets', wasmExecName), wasmExecBytes);
const wasmExecUrl = `${base}assets/${wasmExecName}`;

await build({
  entryPoints: [path.join(here, 'src/main.js')], bundle: true, minify: true, format: 'iife', target: 'es2022', outfile: path.join(out, 'assets/app.js'),
  loader: { '.css': 'css' }, logLevel: 'warning', platform: 'browser', external: [...builtinModules, ...builtinModules.map(m => `node:${m}`)],
  define: { __STACKVM_WASM_URL__: JSON.stringify(stackVmUrl), __GODSVM_WASM_URL__: JSON.stringify(godsVmUrl), __WASM_EXEC_JS_URL__: JSON.stringify(wasmExecUrl) },
});

const hashed = name => { const file = path.join(out, 'assets', name), data = fs.readFileSync(file), stem = name.replace(/\.[^.]+$/, ''), ext = name.replace(/^.*(\.[^.]+)$/, '$1'); const next = `${stem}-${crypto.createHash('sha1').update(data).digest('hex').slice(0, 10)}${ext}`; fs.renameSync(file, path.join(out, 'assets', next)); return next; };
const cssName = hashed('app.css'), jsName = hashed('app.js');

fs.writeFileSync(path.join(out, 'index.html'), `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex" />
  <title>OpenCode</title>
  <link rel="stylesheet" href="${base}assets/${cssName}" />
</head>
<body>
<div id="oc-root">
  <header class="oc-header">
    <span class="title">OpenCode</span>
    <span class="stats" id="hdr-tokens"><span>0 tokens</span><span>0% context</span><span>($0.00)</span><button id="mem-open" type="button" class="oc-mem-btn" title="Memoria y Skills">🧠</button></span>
  </header>
  <div id="messages"></div>
  <p id="status" hidden></p>
  <div class="oc-composer">
    <div class="oc-composer-row">
      <textarea id="composer" placeholder="Pide algo al agente…" disabled rows="1"></textarea>
      <button id="send" type="button" disabled>Enviar</button>
    </div>
    <div class="oc-agent-row"><span class="oc-agent-badge" id="mode-badge">Build</span><span>·</span><button id="mode-switch" type="button" class="oc-mode-link"></button></div>
  </div>
  <footer class="oc-footer"><span><kbd>esc</kbd> cerrar</span><span><kbd>enter</kbd> enviar · <kbd>shift+enter</kbd> nueva línea</span></footer>
  <div id="boot" hidden>
    <p id="boot-text">Preparando tu máquina Linux…</p>
    <div class="oc-bar"><div id="boot-bar"></div></div>
    <small>Reutiliza la misma imagen de Hashcod Bash (unos 25 MB, en caché tras la primera vez).</small>
    <p id="model-text" hidden></p>
    <div class="oc-bar" id="model-bar-wrap" hidden><div id="model-bar"></div></div>
    <small id="model-note" hidden>Modelo de IA local y gratis (Hermes 2 Pro, ~4 GB la primera vez; luego queda en caché). Más lento y limitado que una clave de API real.</small>
    <button id="model-use-key" type="button" class="oc-mode-link" hidden>Usar mi clave de API en su lugar</button>
  </div>
  <div id="key" hidden>
    <form id="key-form">
      <p id="key-intro">Conecta tu clave de API (la misma que usas en Cuaderno de IA, Diagramas o Espacio de agentes) para que el agente piense y llame a sus herramientas.</p>
      <button id="key-use-local" type="button" class="oc-mode-link" hidden>← Usar el modelo local gratis en su lugar</button>
      <label for="key-provider">Proveedor</label>
      <select id="key-provider">
        <option value="anthropic">Anthropic</option>
        <option value="openai">OpenAI</option>
        <option value="openrouter">OpenRouter (cientos de modelos)</option>
      </select>
      <label for="key-model">Modelo</label>
      <input id="key-model" value="claude-sonnet-5-5" />
      <label for="key-value">Clave de API</label>
      <input id="key-value" type="password" autocomplete="off" spellcheck="false" placeholder="sk-ant-…" />
      <label class="consent"><input id="key-consent" type="checkbox" /> Autorizo enviar mis solicitudes a este proveedor con mi clave.</label>
      <p id="key-error" role="alert" hidden></p>
      <button id="key-go" type="submit">Conectar</button>
    </form>
    <p class="oc-mcp-hint">¿Prefieres usar el chat de IA que ya tienes (Claude Desktop, Cursor…) en vez de pegar una clave aquí? Conéctalo por MCP, sin clave: ejecuta el servidor local de <a href="https://github.com/w129/hashcod-codespace/tree/main/mcp/hashcod-agent" target="_blank" rel="noopener">mcp/hashcod-agent</a> y pídele que abra OpenCode y escriba en su chat. Corre en tu equipo; no expone nada nuevo a internet.</p>
  </div>
  <div id="mem" hidden>
    <div class="oc-mem-panel" role="dialog" aria-modal="true" aria-label="Memoria y Skills">
      <header><div class="oc-mem-tabs"><button type="button" class="oc-mem-tab" data-tab="memory" aria-pressed="true">Memoria</button><button type="button" class="oc-mem-tab" data-tab="skills" aria-pressed="false">Skills</button></div><button id="mem-close" type="button" aria-label="Cerrar">×</button></header>
      <section id="mem-tab-memory" class="oc-mem-section">
        <p class="oc-mem-hint">Lo que el agente recuerda entre sesiones (lo edita él con la herramienta "remember", o tú aquí).</p>
        <textarea id="mem-text" rows="10" placeholder="(vacío)"></textarea>
        <div class="oc-mem-actions"><button id="mem-save" type="button">Guardar</button><button id="mem-clear" type="button" class="oc-mem-danger">Borrar memoria</button></div>
      </section>
      <section id="mem-tab-skills" class="oc-mem-section" hidden>
        <p class="oc-mem-hint">Formas de trabajar guardadas; el agente las usa con "use_skill" cuando las menciones.</p>
        <ul id="skill-list"></ul>
        <form id="skill-form">
          <input id="skill-name" placeholder="Nombre (ej. revisar-pr)" maxlength="60" />
          <input id="skill-desc" placeholder="Descripción corta" maxlength="160" />
          <textarea id="skill-body" rows="4" placeholder="Procedimiento completo…"></textarea>
          <button type="submit">Guardar skill</button>
        </form>
      </section>
    </div>
  </div>
</div>
<script src="${base}assets/${jsName}"></script>
</body>
</html>
`);
// the Toolbook warms the browser cache with Hashcod Bash's own manifest for this tool (same image, see src/vm.js)
console.log('opencode built to', out);
