# MCSI skill-creation (en /skills-editor y en Jupyter MFA)

> **2026-12-03:** el editor salió de la pantalla principal; su sitio lo ocupa la tarjeta «Horas pico» ([PEAK_HOURS.md](PEAK_HOURS.md)).
> Ahora se abre en `/skills-editor` y desde Jupyter MFA › Other, con los mismos archivos de este navegador. Lo que sigue describe el
> editor; donde dice «pantalla principal», hoy es esa página. El chat de IA de la pantalla principal sigue trabajando con «Archivos del
> editor»: sin el editor montado los lee y escribe donde el editor los guarda (`ai-chat/editor-bridge.js`).

En pantalla se llama «MCSI skill-creation» (decisión del dueño, 2026-12-04; antes «Editor de skills», desde 2026-12-02); el código y este documento conservan el nombre técnico «editor de código» (`CodeEditor.jsx`, `hce-*`).

Un editor de código de verdad en la pantalla principal, con la forma del CodeBlock de shadcn/ui: cabecera con el icono y el nombre
del archivo, acciones (ajustar líneas, descargar, copiar, vista amplia) y el código con números de línea y líneas resaltadas.

## Qué hace

- **Editar** con CodeMirror 6: resaltado de sintaxis por lenguaje, deshacer/rehacer, autocompletado, cierre de
  paréntesis, plegado, varios cursores (Alt+clic), selección en bloque, sangría con Tab (Esc y luego Tab sale del editor).
- **Buscar y reemplazar** con Ctrl+F (en español), ir a una línea con Ctrl+Alt+G.
- **Resaltar líneas**: clic en el número de línea (como las líneas «highlighted» del CodeBlock); siguen a su texto al editar.
- **HFM**: el SVG original de Hashcod Flavored Markdown identifica el editor al inicio de la barra superior y en la barra de estado. El indicador es fijo y no abre un selector. La extensión del archivo sigue determinando automáticamente su gramática; los bloques de código Python, Java y C en Markdown se conservan.
- **Archivos**: pestañas (hasta 12), archivo nuevo, abrir archivos de tu equipo (texto, hasta 1 MB), renombrar con clic en el
  nombre (la extensión decide el lenguaje), cerrar con «Deshacer».
- **Descargar** el archivo y **copiar** su texto exacto. **Vista amplia** (el mismo editor, con su historial) y Esc para volver.
- **Guardado automático** en este navegador (`localStorage`), Ctrl+S lo confirma. Barra de estado: línea, columna, selección,
  cursores, identidad HFM, líneas y estado del guardado.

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

## Icono del título (cabecera `---`)

Cuando un Markdown empieza con una cabecera `---` … `---`, junto al número de la línea del título sale un botón con un árbol
africano. Al tocarlo se abre a su derecha una ventanita con 300 iconos lineales en 19 grupos, un buscador en español y 10 colores
(negro, el predeterminado) y el **tamaño** (de 14 a 48 px, con −/+ y deslizador, se ve al momento). El icono queda **al final de la fila
del título**: en el editor, pegado al borde derecho de esa línea (la línea crece si el icono es grande); en la vista previa, fuera de la
tabla de la cabecera, en el borde derecho y nivelado con la tabla (centrado con ella de arriba a abajo, sin salirse). También se abre
tocando el icono ya puesto, o desde la paleta (`Icono del título…`). Ctrl+Z lo deshace y «Quitar» lo borra.

El título es la clave `title` de la cabecera o, si no hay, la primera. Se guarda en la propia cabecera, así el archivo sigue siendo
portable:

```yaml
---
Name: Execution of a new process
icon: rocket
icon-color: "#D44C47"   # sin esta línea: negro
icon-size: 28           # sin esta línea: 18 px
---
```

En la vista previa, `icon`, `icon-color` e `icon-size` no salen como columnas. Código: `code-editor/title-icons.mjs` (catálogo y cabecera; 200 de los iconos están en `title-icons-more.mjs`),
`code-editor/TitleIconPicker.jsx` (ventanita) y `markdown-kit.js` (botón e icono en el editor). Prueba:
`node tests/e2e/test_code_editor_title_icon_browser.js` y `node tests/test_title_icons_catalog.mjs` (300 iconos reales, ids únicos, ninguna forma repetida).

## Traducir al inglés mientras escribes (barra de Markdown)

El botón con el icono lineal de traducir (después de «Insertar índice») enciende el traductor. La primera vez descarga el motor y el
modelo español → inglés (unos 22 MB; luego salen de la caché del navegador) y avisa «Traductor listo». Encendido, muestra «EN».

- Cada línea que escribes pasa al inglés **cuando la terminas**: Enter, mover el cursor a otra línea o salir del editor. La línea
  donde está el cursor no se reescribe mientras escribes, ni una que cambió mientras se traducía.
- **Frase terminada:** si la línea acaba en `.` `!` `?` `…` `:` o `;` y dejas el cursor al final unos 2 segundos sin escribir,
  también pasa al inglés (el cursor sigue al final, así que puedes seguir escribiendo). Sin esa puntuación no se toca sola.
- **Alt+Enter** traduce ya la línea del cursor o las líneas seleccionadas, también las escritas antes de encender el botón
  (no parte la línea). Con el traductor apagado no hace nada.
- Se conserva el Markdown: títulos, listas, citas (también dentro de listas y al revés), avisos `> [!NOTE]`, tablas (celda por celda, también dentro de una cita), emojis, **negrita**, *cursiva*, ~~tachado~~,
  ==resaltado==, `código en línea`, enlaces (se traduce su texto, no la dirección), imágenes, URL, HTML, fórmulas, notas al pie y `{{variables}}`.
- **Componentes:** en un **Trace** se traducen el título, la descripción y los comentarios de línea completa del código (`// …`,
  `# …`, `-- …`, `/* … */`, `<!-- … -->` según su lenguaje); en un **diagrama** los textos de `node`, de las flechas `->` y de
  `title`. Nunca sus datos JSON, el código, los ids, las formas ni la tarjeta de repositorio. En cualquier bloque de código con
  lenguaje también se traducen sus comentarios de línea completa (no los que van al final de una línea con código). Un componente
  insertado desde la barra se traduce al momento; lo que escribes en su ventanita, al volver al editor.
- No se traducen la cabecera `---`, el código, las fórmulas `$$`, los bloques HTML ni las referencias `[id]: url`.
- Cada traducción es un paso propio del historial: **Ctrl+Z** devuelve el español de esa línea (y no se vuelve a traducir sola).
- Solo cuenta lo escrito con el botón encendido (o lo que pidas con Alt+Enter): no traduce el documento de golpe. Al apagarlo, lo que escribas queda en español.
- **Privacidad:** el texto nunca sale del navegador. El motor es Bergamot, el de Firefox Translations (Mozilla, MPL-2.0), en WASM
  dentro de un Web Worker; la plataforma sirve el código y el modelo en `components/translator/` (sin CDN ni servicios externos) y
  el navegador comprueba la huella SHA-256 del modelo antes de usarlo.

Cómo está hecho: `first-screen-branched-menu-build/build-translator.mjs` (lo corre `npm run build`) copia el motor del paquete
`@browsermt/bergamot-translator@0.4.9` y descarga por HTTPS el modelo `esen` de Mozilla, comprobando tamaño y SHA-256
(`HASHCOD_TRANSLATOR_MODELS=<carpeta>` usa una copia local). `code-editor/translate-md.mjs` convierte cada línea de Markdown en HTML
con las piezas protegidas como etiquetas y la devuelve a Markdown; `code-editor/live-translate.js` es la extensión de CodeMirror que
vigila las líneas terminadas; `code-editor/translator-engine.js` carga el motor. Las rutas del modelo están permitidas en
`security.php` y en `@static` del `Caddyfile` (con su copia `.gz`). Pruebas: `node tests/test_translate_md.mjs` y, real en Chromium
con el modelo de verdad, `node tests/e2e/test_code_editor_translate_browser.js`.

## GitDock (barra de Markdown, a la derecha del traductor)

El botón con la computadora retro abre la ventana completa de **GitDock** (su título es solo el icono): sube el `.md` abierto a la
bóveda de tu cuenta, abre en el editor lo que gitdock.exe subió y crea o revoca el token que usa gitdock.exe (se muestra una sola vez,
con los comandos de PowerShell listos).
Hashcod habla el mismo protocolo HTTPS + WSS que el servidor de gitdock, así que gitdock.exe se sincroniza con
`https://hashcodcodespace.dev/gitdock`. La ventana trae todo gitdock sin el .exe: bóveda con modos de memoria,
sello E2EE, búsqueda, crear/editar, skills, contexto para IA, resumen y bandeja sin red.
Todo el detalle (rutas, tokens, límites, pruebas) está en [GITDOCK.md](GITDOCK.md).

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

A la derecha, el número de tokens BPE del documento activo completo (`o200k_base`), incluido código, sintaxis Markdown y Trace. Se calcula localmente, sin enviar el texto a un proveedor de IA. El contador se actualiza al editar y muestra cero en documentos vacíos. Prueba: `node first-screen-branched-menu-build/code-editor/document-tokens.test.mjs`. En la vista previa las casillas de tarea se pueden marcar
y cambian el texto de verdad. Todo esto vive en el núcleo (`code-editor/markdown-kit.js`); la barra es `code-editor/MarkdownBar.jsx`.

Las herramientas pesadas (Prettier, marked, DOMPurify) viven en el núcleo diferido y cada una se descarga solo al usarla.

## Cómo está hecho

**Caché del navegador:** las direcciones del editor llevan una huella que cambia sola en cada versión. La página
(`skills-editor-page.php`) la saca de la fecha y el tamaño de `skills-editor.bundle.js/.css`, y el núcleo
(`components/code-editor/bundle-entry.js`) la recibe de `build-id.mjs`, que resume el código de `code-editor/` y escribe
`code-editor/core-version.generated.js` (no se sube). Ya no hay fechas `?v=` escritas a mano que olvidar.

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

## Exportar visualización Markdown a PDF

El icono Markdown-PDF, a la derecha de Markdown-C, descarga el documento activo como `.pdf`. Usa el renderizador saneado del editor en modo lectura, con los SVG originales, bloques Trace, tablas y tema actual. La generación ocurre en el navegador con `html2canvas-pro` y `pdf-lib`, sin subir el texto al servidor. Cada página A4 contiene una captura PNG a escala 2, por lo que el PDF conserva la apariencia pero no una capa de texto seleccionable. Las líneas largas se ajustan al ancho de página, las imágenes deben estar disponibles y autorizar CORS cuando corresponda, y se respeta el plegado de Trace. Límite de 40 páginas por exportación. Prueba de paginación: `node tests/e2e/test_markdown_pdf_layout.mjs`.

## Exportar visualización Markdown a PNG

El SVG Markdown-PNG, inmediatamente después de PDF, descarga el documento activo como una sola imagen PNG. Reutiliza la captura local del PDF y el mismo renderizador saneado de Markdown, incluyendo los iconos de lenguaje y Trace según su estado de plegado. Mantiene el tema claro u oscuro, usa un ancho base de 704 píxeles CSS con el espaciado de la vista previa y escala hasta 2×. No incluye controles del editor ni sube el contenido. Para respetar el límite de 16.384 píxeles por lado y 16 millones de píxeles totales, reduce la escala hasta 1×; si aún no cabe, muestra un aviso para dividir el documento o utilizar PDF, sin recortarlo. Las imágenes externas requieren disponibilidad y permisos CORS. Prueba de dimensiones: `node tests/e2e/test_markdown_png_layout.mjs`.

## Exportar visualización Markdown a HTML

El icono original Markdown-HTML5 a la derecha de Markdown-PNG descarga el documento activo como `.html`, usando el mismo renderizador saneado en modo lectura. Las hojas CSS originales del editor y Trace se incorporan durante la compilación, sin dependencias externas de JavaScript ni controles del editor. Conserva el tema, SVG de lenguajes, tablas, texto seleccionable y enlaces; Trace utiliza `details` y `summary` nativos, con el estado de plegado original. Una política CSP impide ejecutar scripts. Las imágenes con URL externa siguen siendo referencias y requieren acceso a su origen; las imágenes data URI compatibles se conservan. Las rutas relativas se resuelven contra la URL de la plataforma, no contra el disco local. No se sube el documento al servidor. La exportación no modifica el documento original ni el contador de tokens.

## Exportar fuente Markdown a JSON

El icono Markdown-JSON a la derecha de HTML descarga un archivo `.json` local en UTF-8. El esquema versión 1 contiene `version`, `filename`, `format`, `source` (texto exacto del editor) y `blocks` (estructura derivada del lexer Markdown GFM existente). Los bloques conservan títulos, texto, código con lenguaje, listas, tablas, enlaces y propiedades Trace normalizadas; los metadatos YAML se conservan como texto. El campo `source` es la fuente autoritativa y permite recuperar la sintaxis original incluso si el lexer no reconoce una construcción. El HTML que ya forme parte del código fuente se guarda como texto, no como vista renderizada ni código ejecutable. No incluye CSS, capturas, datos de cuenta o resultados de ejecución. No se sube el documento y no se agregan dependencias.

## Exportar como skill (ZIP)

El icono Markdown-ZIP (la insignia M↓ con un archivo ZIP), a la derecha de JSON, descarga el documento activo como **skill** lista
para agentes: `<nombre>.zip` con `<nombre>/SKILL.md`, en el formato abierto de Agent Skills que leen Claude Code (`.claude/skills/`),
Open Vetta (`.vetta/skills/` del proyecto) y otros agentes. La idea viene de Open Vetta (openvetta/open-vetta, Apache-2.0); solo se
sigue su formato público, no se usa su código.

- **name:** sale de `Name:` de la cabecera (o `title:`, el primer título `#` o el nombre del archivo) en minúsculas, sin acentos y con
  guiones, hasta 64 caracteres: «Instalación de la Herramienta» → `instalacion-de-la-herramienta`.
- **description:** la de la cabecera (`description:`, hasta 1024 caracteres, sin `<` ni `>`). Si no hay, se usa el primer párrafo
  del texto y se avisa: conviene escribir una que diga qué hace la skill y cuándo usarla, porque es lo que el agente lee para elegirla.
- La cabecera solo lleva las claves admitidas (`name`, `description`, `license`, `allowed-tools`, `compatibility`, `metadata`); las
  del MCSI (`Name`, `icon`, `icon-color`…) van dentro de `metadata`, así no se pierden. El texto sale tal cual.
- Si no se puede (documento vacío, sin nombre o sin descripción posible, descripción con `<` `>` o de más de 1024 caracteres) avisa
  qué falta y no descarga nada. Todo ocurre en el navegador; no se sube el documento.

Código: `code-editor/skill-export.mjs` y `code-editor/MarkdownSkillZipIcon.jsx`. Pruebas: `node tests/test_skill_export.mjs` y
`node tests/e2e/test_code_editor_skill_export_browser.js` (con `SKILL_VALIDATOR=<ruta a quick_validate.py>` también pasa el ZIP por
el validador oficial de skills).

## Constancia PSOT

El icono Markdown-PSOT (la insignia M↓ con el documento, el sello y el timbre de **Formularios PSOT**), a la derecha del ZIP, abre la
ventana **Constancia PSOT**: emite, con el documento abierto como activo, **el mismo certificado que OpencriptG › PSOT**
(`docs/OPENCRIPTG_PSOT.md`), por la misma ruta (`POST /api/constancia/seal`): firma Ed25519, sello de tiempo RFC 3161, libro, PDF,
`.cod` y asignación a la cuenta, que la ve en «Mis constancias».

- **Los mismos pasos que en OpencriptG:** cuenta destinataria (con las cuentas activas como sugerencias), titular (tipo, nombre o
  razón social, cédula/RNC opcional y cifrada), activo (nombre, tipo, versión, visibilidad, uso de IA y descripción), **códigos del
  certificado** (QR hasta 600 caracteres, código de texto hasta 400 en 13 líneas, Code 128 ASCII hasta 48; hasta 6, con etiqueta y en
  el orden de la lista, que se puede subir, bajar y quitar) y la declaración.
- **El activo es el documento**, tal como está en el editor (también lo no guardado): su SHA-512 se calcula en el navegador y el texto
  nunca se sube. «Volver a leer» recalcula la huella si cambiaste el documento. El nombre, la descripción y la versión salen de la
  cabecera (`Name`/`title`, `description`, `version`), del primer título o del nombre del archivo; el tipo empieza en «Skill».
- **Vista previa en vivo** de la página 3 del PDF: el QR (uqr) y el Code 128 (la misma tabla que el motor Go de OpencriptG,
  `opencriptg-web/internal/label/code128.go`) tal como saldrán. Las reglas de cada código son las del servidor
  (`constanciaValidateCodes()`), así que los errores se ven antes de enviar.
- **Solo con la sesión del administrador**, como en OpencriptG: sin ella la ventana lo explica y no muestra el formulario (el servidor
  tampoco deja emitir). Una cuenta pide su constancia desde «Mis constancias».
- **«Del catálogo»** en cada código abre el **Catálogo de OpencriptG**: los mismos archivos que usa OpencriptG
  (`opencriptg-web/web/ocg/catalog.js` y `generators.js`, 10 100 tipos en 18 categorías), en un trozo aparte del núcleo del editor que
  solo se descarga al abrirlo. Se busca por nombre, id, variante HCV, estándar o categoría y «Generar» crea el valor en el navegador con
  su motor (Web Crypto), como OpencriptG › PSOT (`generate(id, 32)`). El valor se ajusta al código que lo recibe (Code 128 solo ASCII y
  48; QR 600; texto 400 y 13 líneas: se avisa si se recortó, y un tipo que no da ASCII, como los emoji, no entra en un Code 128), la
  etiqueta vacía toma el nombre del tipo y el código lleva su procedencia firmada (`source = {origin: catalogo, type, std}`), visible
  en la tarjeta y en la vista previa. Escribir a mano en el valor la vuelve `manual`.
- **Lo que no se finge:** el Historial y la huella DVC del laboratorio solo existen dentro de OpencriptG (su motor pide su propia
  sesión): los valores generados aquí no se guardan en su Historial y la constancia sale **sin** el bloque `laboratory`.
- Al emitir: número, cuenta, huella y URL de verificación, con **Ver el certificado**, **PDF**, **.cod** y **Verificar**. La pestaña
  **Emitidas** lista las últimas.

Código: `code-editor/MarkdownPsotButton.jsx`, `code-editor/MarkdownPsotIcon.jsx` (keyline H-Rect; radios 42/26/16; muesca de la
insignia a 25 del documento y timbre a 18, como los iconos ZIP y carpeta) y `code-editor/psot/` (`psot.mjs`, `PsotWindow.jsx`,
`psot.css`, `ocg-catalog.js`). En Docker, los dos archivos del catálogo se apartan antes de borrar `opencriptg-web` y vuelven solo
para el build del editor. Pruebas: `node tests/test_mcsi_psot.mjs` (genera un valor de cada uno de los 10 100 tipos con el motor de
OpencriptG y comprueba que, ajustado, el servidor lo acepta en los tres códigos; con `zbarimg` instalado lee de verdad los Code 128 de
la vista previa) y
`node tests/e2e/test_code_editor_psot_browser.js` (router PHP por HTTPS y una TSA local: denegada sin administrador; con el ticket real
del administrador emite, el PDF tiene 3 páginas con «Códigos del certificado» y la credencial firmada lleva la huella del documento y
los códigos tal cual; un Code 128 elegido del catálogo, «UUID v4», llega con su procedencia `catalogo` a la credencial y al PDF).

## HFM: tarjetas de repositorios GitHub

El botón Markdown-GitHub después de JSON inserta un bloque `hashcod-repo` con una URL editable seleccionada. Escribe una URL HTTPS de un repositorio público (owner/repo, opcionalmente .git). El renderizador compartido presenta una tarjeta inspirada en RepoCard de jal-co/ui, con descripción, lenguaje, estrellas, forks, licencia, etiquetas y fecha. Consulta únicamente la API pública de GitHub desde el navegador, sin credenciales; se transmite el identificador del repositorio, no el documento. Caché en memoria de una hora (30 segundos en caso de fallo), límite de ocho repositorios distintos por render y espera máxima de cinco segundos por solicitud. Si GitHub no responde, el enlace sigue disponible. La tarjeta también se renderiza en Markdown Container y exportaciones visuales; HTML conserva los datos capturados, no realiza consultas al abrirse. JSON conserva el bloque lógico repository y el texto fuente. Sin nuevas dependencias. Prueba: `node tests/e2e/test_hfm_repo_card.mjs`.

## HFM: QR temporal de visualización

El SVG Markdown-QR, después de Markdown-GitHub, abre una tarjeta de QR inspirada en TipJarQR. Captura el Markdown activo (incluidos cambios no guardados) y el tema. Al abrir la tarjeta, la sesión activa autoriza el envío temporal de una instantánea de hasta 256 KiB; Redis almacena el contenido con TTL de 20 segundos, y el servidor verifica además la expiración en milisegundos. El token aleatorio de 192 bits se incluye en el fragmento del enlace `/hfm/preview#…` y se elimina de la barra al abrirlo; no se incluye el documento en el QR. El lector no necesita iniciar sesión, sujeto a las restricciones de red de la plataforma. El renderizador HFM saneado muestra el documento en lectura, con Trace, código y tarjetas RepoCard. La tarjeta se renueva automáticamente mientras está abierta; al cambiar de archivo o cerrarla, deja de renovar. Cada QR es válido hasta su propio vencimiento; una visualización ya cargada puede seguir leyéndose. Compartir no protege contra copias del receptor. No existe almacenamiento permanente ni alternativa a Redis: si Redis no está disponible, la emisión falla de forma segura. Las imágenes remotas requieren conectividad.

## HFM: diagramas Graphify

El botón `diagram-block`, inmediatamente después de Markdown-QR, inserta un bloque `hashcod-diagram` con un ejemplo JSON editable y selecciona el título. Edita los datos en el código fuente; el mismo renderizador HFM genera el SVG en lectura, sin ejecutar código ni enviar datos a servicios externos. El esquema acepta `title`, `directed`, `nodes` (`id`, `label`, `detail`, `community`, `community_name`, `accent`) y `links` (o `edges`, con `source`, `target`, `relation`, `confidence`). Se puede pegar el formato node-link JSON de Graphify dentro del bloque. Los enlaces `INFERRED` se dibujan discontinuos. El diseño es una implementación independiente con distribución determinista por capas y admite ciclos, nodos aislados y autoenlaces; los grafos grandes o con conexiones paralelas pueden presentar cruces o superposiciones. No ejecuta el analizador Graphify, no reproduce sus  hyperedges ni todos los atributos de su visualizador. El texto original siempre se conserva. JSON exporta el modelo normalizado de tipo `diagram`; la vista compartida, QR, HTML y exportaciones visuales reutilizan el renderizador. Los diagramas inválidos conservan el código y muestran un mensaje. Límites: 48 nodos, 120 enlaces, 256 KiB por bloque y 24 diagramas renderizados por documento. En móvil, desplazamiento horizontal para legibilidad. El SVG de la barra es provisional porque el adjunto original no estuvo accesible.

Referencias de diseño y formato, no código de terceros incorporado: [Graphify](https://github.com/Graphify-Labs/graphify) (Apache-2.0), [Diagram Design](https://github.com/cathrynlavery/diagram-design) (MIT), [Stitch Skills](https://github.com/google-labs-code/stitch-skills) y [ECC](https://github.com/affaan-m/ECC). Prueba de regresión: `node tests/e2e/test_hfm_diagram.mjs`.

Markdown-Graphify inserta por defecto sintaxis textual: `node inicio "Inicio" start`, `node validar "Validación"`, `node fin "Resultado" end` y relaciones `inicio -> validar` o `validar -> fin "Sí"`. También admite `title "Título"` y el tipo `decision` (rombo). Se conserva el formato Graphify JSON, los metadatos de comunidades y la confianza de las relaciones. El icono utiliza la geometría original del SVG suministrado. La edición es en el texto fuente; la visualización no es un editor de arrastrar nodos. Se conservan los límites existentes de 48 nodos, 120 relaciones y 256 KiB por bloque.

### Perfil visual editorial de Graphify

El icono conserva las tres rutas vectoriales, el grupo de trazos y el círculo del SVG original. La visualización usa roles semánticos de papel, tinta, superficie secundaria, texto y acento neutro, adaptados a HFM a partir de las guías de https://github.com/cathrynlavery/diagram-design (style-guide y type-flowchart). Mantiene los tipos de nodo, metadatos, sintaxis textual, JSON y límites previos. Los conectores ortogonales disponen de un canal lateral para relaciones de retorno y de larga distancia. Los diagramas estrechos se centran sin ampliarse artificialmente; los anchos permiten desplazamiento horizontal. En grafos densos pueden persistir cruces y etiquetas cercanas. Para la captura visual se conserva la materialización de colores existente. Sin dependencias nuevas.

### Estilos de diagramas seleccionables

En la cabecera de cada diagrama del preview editable se ofrece un selector con seis perfiles propios: `original`, `flow`, `workflow`, `technical`, `sketch` y `beam`, inspirados respectivamente en HFM, React Flow UI (https://reactflow.dev/ui), Overflow UI (https://www.overflow.dev/), AntV X6 (https://github.com/antvis/X6), Mermaid (https://mermaid.js.org/) y Magic UI (https://magicui.design/). Son adaptaciones visuales SVG nativas, no instalaciones de esos motores ni copias de sus componentes. Beam es estático. El estilo se guarda en la fuente mediante `style "flow"` o la propiedad JSON `style`; los documentos antiguos conservan el perfil original. El selector modifica el documento con una transacción deshacible, sin cambiar nodos, relaciones o metadatos. En JSON puede normalizar la indentación. Los bloques anidados o ambiguos no se editan mediante el selector; se puede escribir `style` directamente. El selector no aparece en vistas de solo lectura o exportaciones. El estilo queda incorporado en el renderizador compartido y la estructura JSON. No se añaden dependencias. Pruebas: `node tests/e2e/test_hfm_diagram_styles.mjs`.

### Editor visual de diagramas HFM

Cada diagrama editable del preview incluye una barra de iconos vectoriales para añadir figuras (rectángulo, terminal, elipse, decisión, base de datos, documento y nota), conectar nodos, editar nombre/forma/descripción y título del diagrama, elegir un color personalizado, distribuir vertical/horizontalmente, duplicar y eliminar figuras o conexiones. Pulsa una figura para editarla; arrástrala para cambiar su posición. Las flechas del teclado también permiten mover una figura enfocada. Los conectores se recalculan al soltar. Los paneles reutilizan el Popover del editor y los iconos Hugeicons Free ya instalados; se mantienen los seis perfiles visuales. La edición visual convierte un bloque textual en JSON HFM para conservar posiciones y colores (`layout`, `x`, `y`, `color`), preservando sus comentarios en `sourceComments` y campos JSON previos no modificados. No se cambia ningún otro bloque. Los cambios se guardan como transacciones deshacibles; las vistas de solo lectura y exportaciones no muestran herramientas. Se conservan los límites de 48 nodos, 120 conexiones y 256 KiB por bloque. La colocación manual admite hasta 12000 unidades por eje; las conexiones manuales son rectas y pueden cruzarse. Los bloques anidados/ambiguos requieren edición en la fuente. Prueba: `node tests/e2e/test_hfm_visual_diagram.mjs`. No se añaden dependencias.

## En su propia página y en Jupyter MFA

El editor vive en **`/skills-editor`** (`skills-editor-page.php`, entrada `first-screen-branched-menu-build/skills-editor-entry.jsx`
→ `components/skills-editor.bundle.js` y `.css`), a todo el ancho y con el código llenando la ventana. Usa los **mismos archivos** que antes tenía la
pantalla principal (la misma clave de `localStorage`, `hashcodCodeEditor`) y el mismo cobro RaaS (US$1.00 una vez por pestaña, en el primer
cambio real). Pide un periodo activo de la plataforma y solo la propia plataforma puede enmarcarla (`frame-ancestors 'self'`). Es una
herramienta: en una pausa TBU no abre y en ERDT tarda (horas pico). La página es de alto fijo: el código, la vista previa Markdown y el
explorador se desplazan dentro del editor. Pruebas: `tests/e2e/test_code_editor_*_browser.js` (ya contra `/skills-editor`).

En **Jupyter MFA**, el lanzador tiene en **Other** la tarjeta **«MCSI skill-creation»** con el logo HFM del editor tal cual (el mismo trazo de
`code-editor/HfmIcon.jsx`). Al tocarla abre `/skills-editor?embed=jupyter` en una pestaña de Jupyter (sin la cabecera de la página); tocarla
otra vez vuelve a esa pestaña. Código: `jupyter-lite/extensions/hashcod-formats/src/skills-editor.ts`. Prueba:
`JUPYTER_BUILD_DIR=<build> node tests/e2e/test_jupyter_skills_editor.js`.
