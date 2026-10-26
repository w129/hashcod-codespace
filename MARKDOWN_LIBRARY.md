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
