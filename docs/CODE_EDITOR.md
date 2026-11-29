# Editor de código (debajo de la bitácora)

Un editor de código de verdad en la pantalla principal, con la forma del CodeBlock de shadcn/ui: cabecera con el icono y el nombre
del archivo, acciones (ajustar líneas, descargar, copiar, vista amplia) y el código con números de línea y líneas resaltadas.

## Qué hace

- **Editar** con CodeMirror 6: resaltado de sintaxis por lenguaje, deshacer/rehacer, autocompletado, cierre de
  paréntesis, plegado, varios cursores (Alt+clic), selección en bloque, sangría con Tab (Esc y luego Tab sale del editor).
- **Buscar y reemplazar** con Ctrl+F (en español), ir a una línea con Ctrl+Alt+G.
- **Resaltar líneas**: clic en el número de línea (como las líneas «highlighted» del CodeBlock); siguen a su texto al editar.
- **Lenguaje**: abajo, en la barra de estado, se toca el lenguaje y sube una barra con los 58 lenguajes de Hashcod Command (más YAML,
  XML y Texto), con los mismos iconos de sus bloques: los 6 principales en SVG, los demás en PNG de Icons8 y los modernos con su
  insignia de dos letras. Tiene buscador, el actual marcado, flechas, Enter y Esc. Elegir uno cambia la extensión del archivo
  (`code-editor/languages.js` toma la lista de `center-empty-state-build/hatch-extra-languages-data.js`, la misma de los bloques;
  `code-editor/LanguagePicker.jsx`). Los que no tienen gramática propia en CodeMirror usan la más parecida o se ven como texto.
- **Archivos**: pestañas (hasta 12), archivo nuevo, abrir archivos de tu equipo (texto, hasta 1 MB), renombrar con clic en el
  nombre (la extensión decide el lenguaje) o elegir el lenguaje en la barra de estado, cerrar con «Deshacer».
- **Descargar** el archivo y **copiar** su texto exacto. **Vista amplia** (el mismo editor, con su historial) y Esc para volver.
- **Guardado automático** en este navegador (`localStorage`), Ctrl+S lo confirma. Barra de estado: línea, columna, selección,
  cursores, lenguaje, líneas y estado del guardado.

## Barra de herramientas (arriba)

| Herramienta | Qué hace |
| --- | --- |
| **(+) Crear** | Abre hacia abajo el menú de crear: archivo nuevo, carpeta nueva (admite rutas como `src/app`), abrir de tu equipo y plantillas (README.md, .gitignore, package.json, index.html y «Proyecto web», una carpeta con HTML, CSS y JavaScript enlazados). Teclado de menú: ↑/↓, Inicio/Fin, Enter, Esc. Es el lugar para sumar las próximas herramientas de crear. |
| **Archivos** | Explorador desplegable con el árbol de carpetas y archivos (insignias de color por tipo, el archivo actual resaltado): tocar un archivo lo abre; en cada carpeta, crear un archivo o una carpeta dentro y borrarla si está vacía; plegar todas; teclado de árbol (flechas, Inicio/Fin). En la tarjeta angosta va encima del código; en la vista amplia, a la izquierda. Las carpetas y lo plegado se recuerdan. |
| **GitHub** | Conecta tu cuenta con un token personal (enlace para crearlo con los permisos «repo» y «gist» ya marcados) y crea un repositorio (privado o público) con todos los archivos abiertos en el primer commit; después, «Subir cambios» hace un commit nuevo. El token solo vive en tu navegador (en la pestaña, o recordado si lo eliges) y se usa directo con api.github.com: **nunca pasa por el servidor de Hashcod**. |
| **Gist** | Publica el archivo actual como Gist (secreto o público). |
| **Ejecutar** (Ctrl+Enter) | Corre JavaScript en un worker aparte, sin acceso a la página ni a la red; su consola sale abajo; se detiene a los 5 s; admite `await`. |
| **Formatear** (Shift+Alt+F) | Prettier para JavaScript, TypeScript, React, CSS, HTML, Markdown, JSON, YAML y GraphQL; Ctrl+Z lo deshace. |
| **Vista previa** | Markdown renderizado y saneado (DOMPurify); en la vista amplia, al lado del código. |
| **Buscar**, **Ir a línea**, **Plegar** y **Desplegar todo** | Los mandos de CodeMirror. |
| **Consola**, **Tema oscuro**, **A− / A+** | Muestra la consola; tema oscuro (también dentro del editor); tamaño de letra de 11 a 18. Se recuerdan. |
| **ZIP** | Descarga todos los archivos abiertos, con sus carpetas, en un ZIP; las carpetas vacías también van (como carpeta). |
| **Comandos** (Ctrl+Shift+P) | Paleta con todas las acciones, buscable y con sus atajos. |

## Barra de Markdown (debajo de las pestañas, solo en archivos .md)

| Herramienta | Qué hace |
| --- | --- |
| **Párrafo / Título 1–6** | Menú con la muestra de cada tamaño (Ctrl+Alt+0…6); el botón dice el estilo de la línea actual. |
| **Negrita, cursiva, tachado, resaltar, código** | Ctrl+B, Ctrl+I, Ctrl+Shift+X, Ctrl+Shift+H, Ctrl+E. Sobre la selección (o la palabra del cursor) lo ponen y, si ya está, lo quitan. El resaltado es `==texto==` y se ve amarillo en el editor y en la vista previa. Los botones se encienden con el formato donde está el cursor. |
| **Lista, numerada, tareas, cita** | Ctrl+Shift+8 / 7 / 9. Pasan una lista de un tipo a otro; la numerada sigue la cuenta de la de arriba. |
| **Enlace, imagen** | Ctrl+K. Con una dirección seleccionada la convierte en enlace. |
| **Tabla** | Cuadrícula de hasta 8 × 6 para elegir columnas y filas (también con flechas). |
| **Bloque de código, línea, aviso** | Avisos de GitHub (`> [!NOTE]`, consejo, importante, advertencia, precaución), que la vista previa pinta con su color. |
| **Índice** | Inserta la lista de títulos con enlaces; en la vista previa bajan al título. |
| **Controles** | Controles de escritura, cada uno con su interruptor (se recuerdan): `"` → ñ (Ñ con Bloq Mayús o en palabras en mayúsculas), `--` → —, `...` → …, `<<`/`>>` → «», `(c)`/`(r)`/`(tm)` → ©®™ y ¿/¡ al cerrar la pregunta. Nunca actúan dentro del código ni de un enlace, y Ctrl+Z justo después devuelve lo tecleado. |

A la derecha, las palabras y los minutos de lectura (sin contar el código). En la vista previa las casillas de tarea se pueden marcar
y cambian el texto de verdad. Todo esto vive en el núcleo (`code-editor/markdown-kit.js`); la barra es `code-editor/MarkdownBar.jsx`.

Las herramientas pesadas (Prettier, marked, DOMPurify) viven en el núcleo diferido y cada una se descarga solo al usarla.

## Cómo está hecho

| Parte | Archivo |
| --- | --- |
| Tarjeta, pestañas, acciones, vista amplia, guardado | `first-screen-branched-menu-build/CodeEditor.jsx`, `code-editor.css` |
| Núcleo (CodeMirror, tema, idioma, líneas resaltadas) | `first-screen-branched-menu-build/code-editor/editor-core.js` |
| Explorador (árbol) y menú (+) Crear con sus plantillas | `code-editor/FileTree.jsx`, `code-editor/CreateMenu.jsx` |

Una carpeta vacía no existe para Git: al subir a GitHub, cada una lleva un `.gitkeep` vacío para que aparezca en el repositorio.

El núcleo es un módulo aparte (`components/code-editor/`, ~120 KB comprimido) que se descarga solo cuando el editor aparece en
pantalla; cada lenguaje es un trozo propio (25–35 KB) que llega al abrir un archivo de ese tipo. Mientras tanto se ve el código
tal cual. El editor vive en un Shadow DOM: CodeMirror pone ahí sus estilos con hojas construidas (`adoptedStyleSheets`), que la
CSP no bloquea aunque el documento traiga nonces de otra respuesta (pasa al entrar por el candado: antes el editor salía
desarmado, con los números encima del código), y ningún CSS de la plataforma lo afecta. La prueba reproduce ese caso.

Pruebas: `node tests/e2e/test_code_editor_browser.js`, `node tests/e2e/test_code_editor_tools_browser.js` `node tests/e2e/test_code_editor_files_browser.js` y `node tests/e2e/test_code_editor_markdown_browser.js` (con `npm run build` hecho en `first-screen-branched-menu-build`).

## Guardar en el computador

El disquete a la izquierda de cada pestaña guarda el contenido exacto del archivo en UTF-8, incluido el Markdown Trace. En navegadores compatibles usa el selector nativo de archivos; puede reutilizar el destino autorizado mientras la pestaña está abierta. Si el selector no está disponible, inicia una descarga normal. Cancelar no escribe ni descarga. El estado verde solo confirma una escritura nativa completada; la descarga no certifica su finalización. Cerrar el editor no elimina el archivo físico. Los borradores automáticos siguen en el navegador y se excluyen de la sincronización universal. No se crea una biblioteca en el servidor ni se requiere una cuenta para este guardado. Los archivos locales no se sincronizan entre dispositivos; el usuario controla su respaldo.

## Carpeta de sincronización local

El botón de flechas junto al disquete abre la configuración de una carpeta común al editor. El selector nativo autoriza la carpeta; IndexedDB conserva localmente el identificador de acceso, no los documentos. Cada clic de Guardar (o Ctrl+S si hay carpeta vinculada) crea o reemplaza el archivo de la ruta relativa exacta; conserva las subcarpetas y no agrega sufijos a nombres existentes. Cambiar o desvincular la carpeta no elimina archivos. El navegador puede volver a pedir permiso tras recargar. Si la carpeta no admite escritura, no hay descarga silenciosa a otro destino. En navegadores sin File System Access, sigue disponible el guardado individual. Renombrar crea/actualiza la nueva ruta al guardar; no elimina el archivo anterior. No hay sincronización bidireccional ni vigilancia de cambios externos. Prueba: `node tests/e2e/test_code_editor_folder_sync.mjs`.
