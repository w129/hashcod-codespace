# Biblioteca Markdown local

La página 2 de la barra de herramientas abre una biblioteca por cuenta, navegador, perfil y origen. El SVG es el adjuntado por el propietario. El editor ofrece fuente, vista dividida y vista previa; crea, modifica, elimina con confirmación e importa/exporta documentos `.md`. Guardar es explícito y cada documento admite hasta 1 MiB UTF-8 (título hasta 120 caracteres). No hay un límite fijo de documentos ni una cuota ficticia por cuenta.

## Motor y búsqueda

- PGlite 0.5.11 ejecuta PostgreSQL en un Worker y persiste en IndexedDB; `relaxedDurability:false` exige sincronización durable. Web Locks y BroadcastChannel coordinan pestañas y elección de líder. Las versiones previas se comprueban al actualizar para evitar sobrescrituras silenciosas.
- `@electric-sql/pglite-pgvector` 0.0.12 aporta pgvector. Drizzle ORM 1.0.0-rc.4 usa `jit:false` para respetar la CSP sin `unsafe-eval`.
- El repositorio solicitado se integra mediante `@paradedb/drizzle-paradedb` 0.7.1, específicamente `search.cosineDistance`. No se ejecuta la extensión nativa ParadeDB `pg_search`/BM25 en el navegador.
- Vectores locales deterministas de 256 dimensiones representan palabras y fragmentos de texto; la búsqueda ordena por distancia coseno y devuelve hasta 100 coincidencias. Es similitud léxica, **no embeddings semánticos de un modelo de IA**. No requiere API, clave, descarga de modelos ni envía documentos al servidor.

## Almacenamiento y seguridad

`navigator.storage.estimate()` informa uso y cuota estimados de **todo el origen**, compartidos con otras herramientas/cuentas del mismo sitio. La interfaz muestra por separado bytes de documentos de la cuenta; el motor/índices usan espacio adicional. El navegador decide la cuota y si concede `persist()`. Borrar datos del sitio o evicción puede eliminar los documentos: exportar `.md` es la copia portátil. No hay sincronización automática entre dispositivos.

La cuota se consulta al abrir, recuperar foco, cada 30 segundos y con «Actualizar espacio», independientemente del inicio de sesión o la carga del motor. Un fallo de `persisted()` no descarta una estimación válida. «Proteger almacenamiento» solicita el permiso del navegador sin esperar al motor; su concesión no se garantiza.

La sesión existente `/api/platform-auth?action=session` incorpora `userId` (UUID de la sesión autenticada, nunca credenciales). La biblioteca exige sesión y separa bases por UUID; comprueba cambios de cuenta al abrir/recuperar foco/periódicamente y antes de operar. Una sesión caducada bloquea edición pero permite exportar el borrador; cambiar de cuenta limpia la pantalla. Esta separación no cifra documentos ni sustituye las garantías del perfil del navegador frente a acceso local o JavaScript del mismo origen.

Markdown adapta el componente MIT oficial de Control UI (`https://github.com/damien-schneider/control-ui`, `https://control-ui.dev/r/markdown.json`) conservando el contrato `<Markdown content={...} />`, Streamdown y licencia en `center-empty-state-build/control-ui/LICENSE`. Se reemplazan sus primitivas de tema por elementos nativos/CSS del producto. HTML crudo e imágenes externas se bloquean, enlaces solo HTTP/HTTPS/mailto. No se habilitan scripts de documentos.

## Compilación y distribución

`cd center-empty-state-build && npm ci && npm run build` compila UI y worker, copia WASM/data y licencias al directorio canónico `components/markdown/`. Primera carga del motor: aproximadamente 16 MB sin compresión; los assets son del mismo origen. Las dependencias están fijadas en el lockfile. Docker y el workflow Windows usan esta compilación. No se necesitan variables nuevas ni una base en Railway.

Las listas estáticas de Caddy y PHP permiten específicamente `/components/markdown/pglite.data` y `/components/markdown/vector.tar.gz`, además de los formatos JS/WASM existentes. No se autoriza cualquier archivo `.data` o `.gz`. El worker y sus recursos usan `?v=2` para evitar cachés de los errores 404 iniciales; la base IndexedDB conserva su nombre y documentos.

## Verificación

- `node tests/e2e/test_markdown_store.cjs`: PostgreSQL/pgvector real, reapertura persistente, ranking, conflictos, consultas parametrizadas, límites UTF-8, cuotas y eliminación.
- `node tests/e2e/test_markdown_browser.cjs`: bundle real en Chromium, worker, persistencia tras recarga, cuentas/pestañas, XSS, CSP, exportación y móvil. Requiere Playwright y Chromium; `CHROMIUM_PATH` permite seleccionar el ejecutable instalado.
- `node tests/e2e/test_tool_icon_pager_browser.cjs`: navegación y regresión de herramientas existentes.
- `node tests/security/test_markdown_asset_routes.cjs`: PHP y Caddy reales sirven los dos recursos del motor; los archivos de datos/archivo ajenos siguen bloqueados. `PHP_PATH` y `CADDY_PATH` seleccionan ejecutables instalados.

No se ha ejecutado el instalador Windows nativo en esta sesión. Revertir el commit restaura la barra anterior y deja las bases IndexedDB existentes intactas.


## Herramientas de edición

La barra de formato ofrece negrita, cursiva, encabezados, listas, citas, enlaces, código y tablas con selección de texto y deshacer/rehacer. «Herramientas» añade revisión de estilo con línea y regla, preparación de correcciones, conversión de documentos y presentaciones HTML. Las correcciones se aplican explícitamente a un borrador y no sobrescriben una versión editada después; el usuario pulsa Guardar para conservarla localmente.

El coordinador Go invoca los motores originales: markdownlint `mdl` 0.18.1 (Ruby), Microsoft MarkItDown 0.1.9 (Python) y Presenterm 0.16.1 (Rust, exportación HTML sin terminal). No se presentan implementaciones imitadas como si fueran los proyectos originales. Solo las acciones explícitas envían una copia temporal al servidor, con sesión, plan y origen verificados. No hay proveedor de IA ni nuevas claves.

Conversión: PDF con texto, DOCX, PPTX, XLSX, HTML, CSV y TXT, hasta 8 MiB por archivo y 1 MiB de salida. No se realizan OCR, audio, descarga de URL, plugins ni conversiones de nube. Los documentos Office con relaciones externas, incluso hipervínculos, se rechazan; se necesita una copia sin esas relaciones. Presentaciones: separadores `---`, hasta 200 diapositivas y 5 MiB de HTML, sin YAML, imágenes, inclusiones, HTML arbitrario, renderizadores ni ejecución de código. La vista previa usa iframe opaco y el nonce del documento para permitir únicamente el script y estilos del motor bajo la CSP existente; no se debilita la política global.

Rutas nativas bajo `tools/markdown-edit/` bloqueadas por Caddy y PHP. La API `/api/markdown-tools` usa argv fijo, entrada JSON, límites de tiempo/salida, procesos sin credenciales heredadas y carpetas temporales privadas que se eliminan. El motor Linux limita también el tamaño de archivos al exportar; Windows usa supervisión de salida. Las dependencias y licencias se conservan en el directorio de herramientas.

Pruebas adicionales: `tools/markdown-edit/test_native.py` (los motores y siete formatos reales), `tests/e2e/test_markdown_tools_native.php` (fachada PHP con los motores reales), `tests/security/test_markdown_tools_api.cjs`, `tests/e2e/test_markdown_editing_browser.cjs` (bundle completo, motores nativos, nonce CSP, protección contra respuestas antiguas, guardado local y móvil). El flujo Windows compila Go y empaqueta Ruby, el convertidor y Presenterm desde las mismas fuentes y ejecuta pruebas antes de armar el instalador. La ejecución nativa del instalador Windows no se verificó en esta sesión.

## Importación de cuadernos Yuque

«Importar biblioteca de Yuque», debajo del título del editor, lee la carpeta `storage` generada por el exportador original MIT [atian25/yuque-exporter](https://github.com/atian25/yuque-exporter), versión npm 1.0.1. La guía integrada indica cómo ejecutar `npx --yes yuque-exporter@1.0.1` en el equipo del usuario con su variable `YUQUE_TOKEN`. El exportador original realiza la conexión con Yuque; Hashcod solo consume sus archivos locales. No se incorpora su CLI al servidor ni se solicita, guarda o transmite el token en la plataforma. No hay sincronización directa con Yuque.

El selector de carpeta conserva la jerarquía de rutas en la revisión; el selector múltiple de `.md`/`.markdown` sirve de alternativa. Se interpretan los campos `title` y `url` del frontmatter que emite `src/lib/doc.ts` del repositorio. El cuerpo y frontmatter se conservan íntegros; el título visible se normaliza a una línea y hasta 120 caracteres. La procedencia HTTPS de yuque.com/www.yuque.com se muestra como texto. No se crean carpetas en la base: los documentos siguen en su lista única. No se importan imágenes, adjuntos ni `.meta`; sus referencias se conservan en el texto, pero no se habilita navegación de enlaces relativos ni cargas externas en la vista previa.

El usuario revisa y selecciona antes de pulsar Importar. Se crean IDs nuevos, se mantienen el borrador y los documentos existentes; repetir el lote crea copias nuevas. Hasta 200 documentos de 1 MiB cada uno y 16 MiB de texto/títulos por lote; la carpeta puede contener hasta 5000 entradas. UTF-8 estricto, rutas sin traversal, frontmatter hasta16KiB, YAML sin aliases ni claves duplicadas; se ignoran archivos internos/recursos sin leerlos. Un documento inválido rechaza la preparación completa. La base valida nuevamente todo el lote antes de escribir e inserta en una sola transacción, seguida de sincronización del filesystem IndexedDB. Un fallo SQL revierte el lote; un error de persistencia del navegador impide confirmar el guardado durable. La sesión se comprueba antes de importar; una sesión caducada o cambio de cuenta limpia la selección. Se mantiene el índice vectorial local existente.

Pruebas: `node tests/e2e/test_yuque_import.cjs` (formato original y entradas adversas), `node tests/e2e/test_markdown_batch_store.cjs` (PGlite/pgvector real, validación, rollback, documentos previos) y `node tests/e2e/test_yuque_browser.cjs` (bundle y Worker reales, carpeta, selección, borrador, recarga, XSS, sesión y móvil). La integración usa el mismo bundle en web y escritorio, sin dependencias nuevas ni cambios de esquema. Falta ejecutar el instalador Windows nativo y una exportación con una cuenta Yuque real.

## 1000 familias tipográficas y estilos de lectura

El selector «Tipografía», debajo de la importación de Yuque, ofrece búsqueda por nombre y exactamente 1000 familias reales distintas de Fontsource, con archivos WOFF2 locales. No son combinaciones repetidas de una sola fuente. Las fuentes se validan por SHA256, familia, formato y cobertura de letras latinas, números, ñ, vocales acentuadas y ü; el catálogo registra versión y licencia de cada paquete. Se incluye una variante vertical por familia (400 cuando está disponible; el peso más próximo en otros casos). La negrita/cursiva puede sintetizarla el navegador: no se distribuyen todos los pesos ni alfabetos de cada familia.

El repositorio solicitado se usa mediante el plugin oficial `@tailwindcss/typography@0.5.20`, compilado con Tailwind CSS 3.4.19. Sus reglas `hmd-prose` están limitadas a la vista previa, sin reset global. Cinco escalas reales: 14, 16, 18, 20 y 24 px, con proporciones de encabezados, márgenes, listas y tablas del plugin. La familia y tamaño también se aplican al texto fuente; los bloques de código de la vista previa mantienen fuente monoespaciada. Cambiar apariencia no modifica el Markdown ni el estado de borrador.

La preferencia se guarda en localStorage por UUID de cuenta y navegador; solo se aceptan IDs presentes en el catálogo y las cinco escalas. No se incluye en el archivo `.md` exportado ni en el almacenamiento documental. La opción Sistema restaura la fuente predeterminada. Al abrir el editor no se cargan las 1000 fuentes: FontFace solicita únicamente la elegida desde el mismo origen, con hash de caché. El cargador limita las fuentes instaladas a seis, deduplica peticiones, protege la selección ante respuestas antiguas y ofrece reintento tras un error/timeout. No se consulta Google Fonts ni otro CDN desde el navegador.

El paquete fuente en `tools/markdown-fonts/` conserva fuentes y licencias en ocho partes del ZIP y un manifiesto `archive.json`, con hashes de integridad. `node scripts/build-markdown-fonts.cjs` extrae sin red, valida el catálogo y hashes y genera los recursos servidos en `components/markdown/fonts/` y el archivo descargable `components/markdown/font-licenses.css` (solo comentarios con los avisos completos). Se ejecuta al inicio del build común web/escritorio. Requiere Python3 estándar, disponible en Docker y en los runners Windows. No se cambia CSP ni el esquema de documentos.

Pruebas: `test_markdown_font_assets.cjs`, `test_markdown_font_loader.cjs`, `test_markdown_typography.cjs`, `tests/security/test_markdown_font_archive.py` y `test_markdown_fonts_browser.cjs` bajo tests/e2e salvo la prueba de seguridad. La última carga las 1000 familias en Chromium, compara métricas de fuentes distintas y comprueba búsqueda, tamaños, preferencias por cuenta, reintento, texto intacto, código monoespaciado y móvil. El instalador Windows nativo sigue pendiente de verificación.

## Resaltado permanente, marcas y búsqueda

El texto fuente siempre dispone de resaltado automático, con selector de lenguaje (Markdown, Texto y lenguajes de código). La edición sigue en un textarea nativo: selección, caret, IME, deshacer/rehacer, selección de línea y fuente/tamaño conservan su contrato. Una capa visual con las mismas métricas dibuja los colores sin alterar el contenido; sus resultados antiguos se descartan al escribir o cambiar de documento. El scroll se sincroniza y la navegación a coincidencias usa la posición visual, incluidas líneas envueltas. La barra de resultados muestra posiciones aproximadas del documento.

Prism React Renderer 2.4.1 y las gramáticas PrismJS 1.30.0 producen tokens reales; Rainbow 2.1.7 aporta sus motores originales D/Scheme/Smalltalk. Solo el motor se ejecuta en un Worker local, sin escaneo DOM, eval, HTML insertado ni ejecución del código escrito. Límites: 1 MiB de entrada,12 000 segmentos, máximo tres Workers, cancelación al editar y timeout de 1,5 s. Si se alcanza un límite, el texto permanece editable con un aviso de resaltado simplificado. El worker nuevo usa `/components/markdown/markdown-highlight-worker.js?v=1`; sus cambios futuros deben incrementar la versión para invalidar caché. `build-highlighting.cjs` compila el worker y conserva las licencias.

La vista previa usa el componente Highlight original de Prism para bloques pequeños. Los fences `diff`/`patch` muestran comparación lateral, números e intralínea, adaptando la alineación MIT de banga/git-split-diffs; no ejecuta Git ni el CLI de terminal. Intralínea usa prefijo/sufijo Unicode acotados. Hasta 16 KiB/400 líneas por bloque Prism,64 KiB/1000 líneas por diff y 128 KiB UTF-8 por documento para tokenizar código en el hilo principal; por encima se muestra código literal con etiqueta explícita. El código desconocido y los bloques inline siguen siendo texto seguro y monoespaciado.

«Resaltar texto» añade `==texto==` al borrador, línea por línea en una selección multilínea. Es una extensión de este editor; no todos los lectores Markdown externos la interpretan. La vista previa solo añade el tag inerte mark a la política existente de Streamdown, sin atributos nuevos ni HTML crudo. Hasta 2000 marcas manuales por documento; el resto se conserva literal. Fuente Markdown/Texto resaltan también esa notación; código inline/fences Markdown permanece literal. Guardar sigue siendo explícito.

Ctrl+F abre búsqueda literal, con opción de mayúsculas, anterior/siguiente (también F3/Mayús+F3), contador y hasta 2000 coincidencias. Esc en el campo limpia la búsqueda. La fuente usa marcas React y la vista previa usa CSS Custom Highlight API en navegadores compatibles, sin mutar el DOM renderizado por React. El diseño de búsqueda toma como referencia Kapeli/HighlightedWebView: su subclase nativa de WebView macOS no se ejecuta en web/Windows. No se envía texto a ningún servicio.

Pruebas nuevas: `tests/e2e/test_markdown_highlight_engine.cjs`, `test_markdown_preview_highlight.cjs`, `test_markdown_find.cjs` y `test_markdown_highlighting_browser.cjs`. Se verifican Prism y Rainbow reales, conservación de texto/CRLF/tabulaciones, XSS, límites, marcas densas, emojis, búsqueda literal, navegación en líneas envueltas con la tipografía Inter real, scroll, cambio de lenguaje, deshacer y móvil. La prueba de biblioteca previa se conserva, distinguiendo la tabla del documento de las nuevas tablas diff. Se compilaron el bundle del editor, estilos y worker con sus scripts; no se repitió la reconstrucción del paquete de fuentes sin cambios. El instalador Windows nativo sigue sin verificarse.

