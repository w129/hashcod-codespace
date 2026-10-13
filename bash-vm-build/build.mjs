// Builds the Bash terminal app to ../apps/bash/ (served by bash-app.php at /apps/bash/). Run `sh build-image.sh <out>/image` first.
//   usage: BASH_BASE=/apps/bash/ [BASH_IMAGE_DIR=<dir with the image>] node build.mjs [outDir]
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { builtinModules } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, process.argv[2] || '../apps/bash');
const base = process.env.BASH_BASE || '/apps/bash/';
const imageDir = process.env.BASH_IMAGE_DIR ? path.resolve(process.env.BASH_IMAGE_DIR) : path.join(out, 'image');
for (const f of ['bzImage', 'rootfs.cpio.gz', 'devpack.cpio.gz', 'catalog.json']) if (!fs.existsSync(path.join(imageDir, f))) throw new Error(`Missing ${f}: run "sh build-image.sh ${imageDir}" first.`);
const tmp = fs.mkdtempSync(path.join(path.dirname(out), '.bashimg-'));
fs.cpSync(imageDir, tmp, { recursive: true });
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'assets'), { recursive: true });

// big binaries get content-hashed names: /assets/ is served immutable, so a new image must change its URLs
const put = (src, name) => { const data = fs.readFileSync(src), hash = crypto.createHash('sha1').update(data).digest('hex').slice(0, 10), ext = name.match(/(\.[^.]+(\.gz)?)$/)?.[1] || ''; const file = `${name.slice(0, name.length - ext.length)}-${hash}${ext}`; fs.writeFileSync(path.join(out, 'assets', file), data); return `${base}assets/${file}`; };
const assets = {
  wasm: put(path.join(here, 'node_modules/v86/build/v86.wasm'), 'v86.wasm'),
  seabios: put(path.join(here, 'vendor/bios/seabios.bin'), 'seabios.bin'), vgabios: put(path.join(here, 'vendor/bios/vgabios.bin'), 'vgabios.bin'),
  kernel: put(path.join(tmp, 'bzImage'), 'bzImage.bin'), initrd: put(path.join(tmp, 'rootfs.cpio.gz'), 'rootfs.cpio.gz'), devpack: put(path.join(tmp, 'devpack.cpio.gz'), 'devpack.cpio.gz'),
  catalog: JSON.parse(fs.readFileSync(path.join(tmp, 'catalog.json'), 'utf8')),
};
fs.copyFileSync(path.join(tmp, 'SHA256SUMS'), path.join(out, 'SHA256SUMS'));
fs.rmSync(tmp, { recursive: true, force: true });

await build({
  entryPoints: [path.join(here, 'src/main.js')], bundle: true, minify: true, format: 'iife', target: 'es2022', outfile: path.join(out, 'assets/app.js'),
  define: { __ASSETS__: JSON.stringify(assets) }, loader: { '.css': 'css' }, logLevel: 'warning', platform: 'browser', external: [...builtinModules, ...builtinModules.map(m => `node:${m}`)],
});
const hashed = name => { const file = path.join(out, 'assets', name), data = fs.readFileSync(file), stem = name.replace(/\.[^.]+$/, ''), ext = name.replace(/^.*(\.[^.]+)$/, '$1'); const next = `${stem}-${crypto.createHash('sha1').update(data).digest('hex').slice(0, 10)}${ext}`; fs.renameSync(file, path.join(out, 'assets', next)); return next; };
// the page's own CSS plus xterm's (esbuild emitted app.css next to app.js)
fs.appendFileSync(path.join(out, 'assets/app.css'), '\n' + fs.readFileSync(path.join(here, 'src/app.css'), 'utf8'));
const cssName = hashed('app.css'), jsName = hashed('app.js');
const logo = fs.readFileSync(path.join(here, 'src/logo.svg'), 'utf8');
fs.writeFileSync(path.join(out, 'index.html'), `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex" />
  <title>Hashcod Bash</title>
  <link rel="stylesheet" href="${base}assets/${cssName}" />
</head>
<body>
<div class="hb-frame">
  <aside class="hb-side">
    <button class="logo" title="Hashcod Bash" tabindex="-1">${logo}</button>
    <button data-panel="catalog" title="Catálogo de bash-it"><svg viewBox="0 0 24 24"><rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/></svg></button>
    <button data-panel="commands" title="Mis comandos"><svg viewBox="0 0 24 24"><path d="M8 4c-2 0-3 1-3 3v2c0 1-.8 2-2 3 1.2 1 2 2 2 3v2c0 2 1 3 3 3M16 4c2 0 3 1 3 3v2c0 1 .8 2 2 3-1.2 1-2 2-2 3v2c0 2-1 3-3 3"/></svg></button>
    <button data-panel="files" title="Archivos y exportar"><svg viewBox="0 0 24 24"><path d="M3.5 7a2 2 0 0 1 2-2H10l2 2.5h6.5a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/></svg></button>
    <span class="sp"></span>
    <button data-panel="settings" title="Ajustes (memoria y paquete de desarrollo)"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg></button>
    <button id="btn-help" title="Ayuda de bash-it"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17h.01"/></svg></button>
    <button id="btn-reset" title="Borrar lo guardado"><svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13"/></svg></button>
  </aside>
  <div class="hb-main">
    <header class="hb-top"><span class="hb-tab"><i></i>bash</span><span class="sp"></span><button id="btn-local-end" class="hb-switch" type="button" hidden title="Terminar el shell local y todo lo que dejó corriendo">Terminar sesión</button><button id="btn-local" class="hb-switch" type="button" title="Cambiar entre el Bash del navegador y una terminal real en este equipo">Terminal: navegador</button><small id="top-note">Bash real · todo se ejecuta en tu navegador</small></header>
    <div class="hb-body">
      <div id="term"></div>
      <aside class="hb-panel" id="panel" hidden><header><span id="panel-title"></span><button id="panel-close" aria-label="Cerrar">×</button></header><div id="panel-body"></div></aside>
      <div id="boot">${logo}<p id="boot-text">Preparando tu Bash…</p><div class="hb-bar"><div id="boot-bar"></div></div><small>La primera vez se descargan unos 25 MB (se guardan en caché). Los comandos se ejecutan en una máquina Linux dentro de esta pestaña, sin acceso a la plataforma.</small></div>
    </div>
    <dialog id="local-dlg" class="hb-dlg" aria-labelledby="local-dlg-title">
      <h2 id="local-dlg-title">Terminal real en este equipo</h2>
      <p>Esto abre un shell <b>real en tu computador, con tus permisos de usuario</b> (puede leer y borrar tus archivos). Hace falta el <b>agente local</b>, un programa que ejecutas tú mismo (<code>node agent.js</code> en la carpeta <code>local-agent</code> del repositorio). Es opcional: sin él, el Bash del navegador sigue funcionando.</p>
      <p>Tu equipo te pedirá aprobar esta conexión. Aprueba solo si ejecutaste el agente tú.</p>
      <p><b>Tu shell sigue corriendo</b> aunque cierres esta pestaña, mientras tu computador siga encendido y el agente en marcha; al volver se recupera con su historial. «Terminar sesión» lo detiene junto con todo lo que lanzó.</p>
      <p id="local-msg" role="status"></p>
      <div class="hb-row"><button id="local-go" class="hb-btn" type="button">Conectar</button><button id="local-cancel" class="hb-btn" type="button">Cancelar</button></div>
    </dialog>
    <footer class="hb-status"><span id="status-left">Iniciando…</span><span id="status-right"></span></footer>
  </div>
</div>
<script src="${base}assets/${jsName}"></script>
</body>
</html>
`);
fs.copyFileSync(path.join(here, 'NOTICES.txt'), path.join(out, 'NOTICES.txt'));
// the Toolbook warms the browser cache with these when the user points at the tool (small, mutable file: not under /assets/)
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({ warm: [assets.wasm, assets.seabios, assets.vgabios, assets.kernel, assets.initrd] }));
console.log('bash-vm built to', out);
