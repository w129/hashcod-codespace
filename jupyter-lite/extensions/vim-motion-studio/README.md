# Vim Motion Studio

Edición modal **Vim** en los editores de archivos y en las celdas de notebooks de JupyterLab, sin reemplazar su editor.
El motor es [@replit/codemirror-vim](https://github.com/replit/codemirror-vim) 6.3.0 (MIT), el mismo CodeMirror 6 que usa
JupyterLab. IdeaVim (JetBrains) sirvió de referencia de comportamiento: no se copió código suyo, que es Kotlin para IntelliJ.

**Dónde está:** tarjeta «Vim Motion Studio» en la sección *Go Dev Studio* del Launcher, botón con su icono a la derecha de los de
Go Dev Studio en la barra superior, *Settings → Activar Vim / Configurar Vim Motion Studio*, paleta de comandos, e indicador
`VIM: NORMAL` en la barra inferior (un clic lo activa o lo desactiva). Viene **desactivado**; se activa al instante y sin recargar.

## Qué hace (todo comprobado en el navegador, ver «Pruebas»)

| Herramienta | Qué funciona |
|---|---|
| Modos | NORMAL, INSERT (`i a o`…), VISUAL (`v`), VISUAL LINE (`V`), VISUAL BLOCK (`Ctrl+V`), REPLACE (`R`), `Esc`; indicador en la barra inferior. |
| Movimientos | `h j k l w b e 0 $ ^ gg G % f t ; ,` y repeticiones (`5j`, `3w`, `10G`). Navegar no modifica el texto. |
| Operaciones | `dd yy p P x dw cw ciw di( ci" > <`, `u`, `Ctrl+R`, `.`. Deshacer usa el historial del propio JupyterLab, con un paso por orden de Vim (una inserción completa es un paso). |
| Buscar y sustituir | `/` `?` `n` `N` `*` `#`, resaltado, `:noh`; `:s` y `:%s/a/b/g`; con `c`, confirmación una a una; con muchas coincidencias (20 por defecto), **vista previa** antes de reemplazar. Expresiones regulares de JavaScript (`pcre`). |
| Macros y registros | `qa … q`, `@a`, `@@`, `"ayy`, `"ap`. **Límite**: 10 000 teclas por macro y 50 niveles de `@` (una macro que se llama a sí misma se detiene con un aviso). Mientras una macro se reproduce, no puede guardar, cerrar ni abrir herramientas. El panel muestra los registros (y las teclas y el texto de cada macro) y permite vaciarlos. |
| Línea de comandos | `:w`, `:q`, `:wq`, `:x`, `:e archivo`, `:bn`, `:bp` usan los comandos oficiales de JupyterLab (si hay cambios sin guardar, JupyterLab pregunta). `:set number`, `:set relativenumber` (y `no…`). Del motor: `:g`, `:v`, `:normal`, `:sort`, `:registers`, `:marks`, `:undo`, `:redo`, `:map`… **No hay `:!`** ni nada que ejecute comandos del sistema. |
| Go Dev Studio | `:GoCreate :GoComplete :GoInspect :GoRefactor :GoTest :GoDebug :GoModules :GoDatabase` y `<leader>gc gs gi gr gt gd gm gb`, por sus identificadores `godev:*`. Si Go Dev Studio no está instalado, lo dice. |
| Navegación | `<leader>p` paleta de comandos, `<leader>l` Launcher, `<leader>b` explorador, `gt`/`gT` pestaña siguiente/anterior, `:e`, `:bn`/`:bp`. |
| Atajos | Tecla líder (Espacio, `,`, `\`, `;`), atajos propios de teclas o de comandos de JupyterLab (los no registrados se marcan), por modo. |
| `.vimrc` / `.ideavimrc` | Importación pegando el texto, de un **subconjunto seguro**: `map/noremap/nmap/nnoremap/imap/inoremap/vmap/vnoremap/xmap/xnoremap`, `set number/relativenumber`, `let mapleader`. Cualquier otra línea (`:!`, `system()`, `:source`, `:autocmd`, `<Cmd>`, opciones desconocidas…) se rechaza y se dice por qué. Nunca se lee un archivo por sí solo. |
| Configuración | Servicio de ajustes de JupyterLab: persiste entre sesiones. Activar, indicador, números relativos, macros, comandos de Go, tecla líder, límite de macros, umbral de vista previa, acción de la tarjeta, Vim por tipo de archivo, atajos, restaurar valores por defecto. |
| Notebooks | Vim solo dentro de la celda en edición. `Esc` sale de INSERT/VISUAL y se queda en la celda; otro `Esc` en NORMAL sale al modo de comandos del notebook. `Mayús+Enter`, `Ctrl+Enter`, `Ctrl+S`, `a`/`b`, `j`/`k` del notebook siguen igual. |
| Lenguajes | Cualquier editor de CodeMirror: Go, Python, TypeScript, JavaScript, YAML, CoffeeScript, Dua (como texto), JSON, SQL, Markdown, celdas. Vim edita: no ejecuta lenguajes. |

## Lo que no hay (sin fingirlo)

- Complementos de IdeaVim (*surround*, *easymotion*, *commentary*, *multiple-cursors*…), `:action` de IntelliJ, `ideajoin`,
  `ideaput`. Para comandos de JupyterLab se usa `:VmsRun id` o un atajo de tipo «comando».
- `ignorecase`, `smartcase`, `hlsearch`, `incsearch` como opciones: el motor no las tiene.
- Etiquetas de `pprof`, servidores de lenguaje: en el JupyterLab del navegador no hay `jupyterlab-lsp`; la inteligencia de Go
  llega por Go Dev Studio (`:GoComplete`, `:GoInspect`).
- `:q` cierra la pestaña, nunca el servidor ni el navegador; `:q!` no descarta cambios a la fuerza (JupyterLab pregunta).

## Estructura

```
src/activation   activatePlugin (todo se conecta aquí), editorRegistry (extensión del editor), compatibility
src/core         vimEngine (motor + Ex + guardián de macros + atajos), modeController, macroManager, searchController
src/commands     exCommands (comandos Ex y de Go Dev Studio)
src/integrations codemirror (compartimentos por editor), jupyterlab (dueño de cada editor, opciones, historial), notebooks,
                 substitutePreview, goDevStudio, languageServer
src/settings     defaults, keymapParser (.vimrc seguro), settingsManager
src/ui           vimStatusBar, configurationPanel, launcherWidget (tarjeta y botón), commandPalette (paleta y menú)
schema/          plugin.json (ajustes persistentes)
scripts/         install.py · install-windows.ps1 · verify-installation.ps1 · make-manifest.cjs · gen-icon.cjs
```

Arranque ligero: al cargar solo se registran comandos, tarjeta, botón e indicador; los editores reciben Vim únicamente mientras
está activado para su tipo de archivo. Cada editor tiene su compartimento: activar o desactivar no recrea nada, y al cerrar un
editor sus *listeners* se quitan (la prueba abre y cierra archivos y comprueba que no crecen). Sin backend.

## Instalar en un JupyterLab local (Windows, macOS, Linux)

Necesitas el Python donde ya tienes JupyterLab 4. No instala Docker, no descarga nada y no recompila JupyterLab.

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1
```

```powershell
powershell -ExecutionPolicy Bypass -File scripts\verify-installation.ps1
```

En macOS o Linux, `python scripts/install.py` y `python scripts/install.py --check`. El instalador comprueba la versión de
JupyterLab y la integridad de cada archivo (`install-manifest.json`, SHA-256). Si ya está la misma versión, no hace nada. Al
actualizar guarda la anterior en `share/jupyter/vim-motion-studio-backups/` (las 3 últimas) y la restaura si JupyterLab no da la
nueva por buena. Registra la versión en `share/jupyter/vim-motion-studio-install.json`. No toca tus ajustes ni tus notebooks.
`--uninstall` la quita (y guarda una copia). Reinicia JupyterLab o recarga la página después.

## Pruebas

| Prueba | Qué cubre | Resultado |
|---|---|---|
| `node tests/run-unit.cjs` | `.vimrc` seguro, atajos, tecla líder, configuración, modos, guardián de macros, `:s` | 15/15 |
| `node tests/e2e/test_vim_motion_studio.js` (raíz del repo) | JupyterLite real en Chromium: tarjeta, botón, indicador, modos, movimientos, operaciones, deshacer, búsqueda, vista previa de `:s`, macros y límite, registros, `:w`, `:set relativenumber`, `:GoTest`, `<leader>p`, activar/desactivar, persistencia tras recargar, notebooks, *listeners* | pasa |
| `JUPYTER_PY=… node tests/local-jupyterlab.cjs` | instalación con `install.py` en un **JupyterLab 4.5.7 de escritorio** servido por HTTPS: activar, modos, `dd`/`u`, Launcher, ajustes guardados | pasa |
| `install.py` | primera instalación, repetición sin cambios, archivo manipulado rechazado, actualización con copia, vuelta atrás, `--check`, `--uninstall` | pasa en Linux |

Los `.ps1` no se pudieron ejecutar aquí (no hay Windows): solo buscan Python con JupyterLab y llaman a `install.py`, que sí está probado.

## Construir

```bash
PATH=<venv con jupyterlab 4.5.7>/bin:$PATH npm install && npm run build && node scripts/make-manifest.cjs
```

Licencias: @replit/codemirror-vim (MIT), JupyterLab (BSD-3-Clause). Icono: el que entregó el dueño (`src/icons/`).
