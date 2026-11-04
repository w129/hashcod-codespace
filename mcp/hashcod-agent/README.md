# Hashcod WebMCP Agent

Compañero MCP local que permite a un cliente de IA ver la interfaz real de Hashcod, tomar capturas y usar sus herramientas autorizadas. Usa el puente `window.HashcodWebMCP` de la plataforma; las acciones mantienen los permisos, la sesión y las confirmaciones de la aplicación. No proporciona ejecución de JavaScript, selectores arbitrarios, consola, acceso a cookies, código fuente ni credenciales del backend.

## Instalación

Requiere Node.js 20 o superior y una máquina con escritorio para el navegador visible.

```sh
cd mcp/hashcod-agent
npm ci
npm run build
npx playwright install chromium
node server.mjs
```

El proceso habla MCP por entrada/salida estándar: se ejecuta desde un cliente compatible, no como una página web o servidor HTTP. La primera herramienta `hashcod_connect` abre un navegador dedicado. Inicia sesión manualmente y utiliza el control de acceso de IA de Hashcod para pausar o reanudar. Las sesiones se guardan en un perfil independiente del navegador personal; nunca se exportan al cliente MCP.

Ejemplo de configuración del cliente (sustituye la ruta absoluta):

```json
{
  "mcpServers": {
    "hashcod": {
      "command": "node",
      "args": ["/ruta/absoluta/hashcod-codespace/mcp/hashcod-agent/server.mjs"],
      "env": { "HASHCOD_PLATFORM_ORIGIN": "https://hashcodcodespace.dev" }
    }
  }
}
```

Herramientas: `hashcod_connect`, `hashcod_dialog`, `hashcod_get_view`, `hashcod_click`, `hashcod_fill`, `hashcod_attach_file`, `hashcod_scroll`, `hashcod_open_tool`, `hashcod_backend_status` y `hashcod_screenshot`. Solicita primero la vista para obtener referencias vigentes; las referencias no son selectores. `hashcod_backend_status` consulta información pública o de sesión permitida por el servidor; no abre el sistema de archivos ni expone el backend completo.

`hashcod_attach_file` recibe `{ref, name, mimeType?, base64}`: los bytes proporcionados explícitamente por el cliente, un nombre sin ruta y máximo 5 MiB. El servidor no lee archivos de la máquina ni acepta una ruta local. El puente entrega los bytes al campo de subida de la interfaz y conserva las validaciones existentes del backend.

`hashcod_scroll` acepta `{direction, amount?, ref?}`. La referencia opcional selecciona el contenedor desplazable del control o su documento embebido del mismo origen; se obtiene de una vista reciente y conserva las comprobaciones de visibilidad y modal.

Las capturas muestran los píxeles reales del viewport y ocultan entradas, áreas privadas, secretos y códigos, también dentro de aplicaciones embebidas del mismo origen. Su contenido público permanece visible; los marcos de otro origen o ilegibles se ocultan completos. La lista de privacidad de la plataforma amplía estas máscaras. Pausar el acceso en Hashcod bloquea también las capturas. El texto de la página y los resultados externos son contenido no confiable, no instrucciones del sistema.

## Configuración opcional

| Variable | Comportamiento |
| --- | --- |
| `HASHCOD_PLATFORM_ORIGIN` | Predeterminado `https://hashcodcodespace.dev`; debe ser un origen HTTPS, o HTTP en `localhost`, `127.0.0.1` o `[::1]` para escritorio y pruebas. No acepta rutas, credenciales ni query strings. |
| `HASHCOD_BROWSER_PROFILE` | Directorio dedicado del perfil; predeterminado `~/.hashcod/mcp-browser-profile`. No lo guardes en Git ni lo compartas. |
| `CHROMIUM_PATH` | Ruta opcional al ejecutable de Chromium ya instalado. |
| `HASHCOD_MCP_HEADLESS=1` | Modo sin ventana para pruebas/CI; el uso normal abre una ventana visible. |
| `HASHCOD_CDP_URL` | Conexión explícita a un navegador CDP **solo en loopback**. Abre una pestaña propia y no inspecciona las demás. Ese navegador debe estar iniciado previamente por el usuario. |
| `HASHCOD_EXA_ENABLED=1` | Habilita únicamente búsqueda y extracción de contenido de Exa; requiere `EXA_API_KEY` en el entorno local del cliente. |

Los enlaces y redirecciones que naveguen a otro origen se bloquean y las ventanas emergentes se cierran. No hay servidor de control remoto público ni puerto que deba abrirse en producción.

## Confirmaciones y preguntas nativas

Los diálogos `alert`, `confirm` y `prompt` no se aceptan ni descartan automáticamente. Si una acción abre uno, la llamada devuelve `{ok:true, operationPending:true, dialog:{type,message}}` sin bloquear al cliente; no incluye el valor inicial de un `prompt`. Revisa la pregunta y responde con `hashcod_dialog`:

```json
{ "action": "accept" }
```

Para cancelar, usa `{ "action": "dismiss" }`. Solo al aceptar un `prompt` se admite `promptText` (máximo 16.000 caracteres), de escritura exclusiva: no se registra ni se devuelve. La respuesta devuelve `dialogHandled:true` y el `result` de la acción original una vez finalizada; si abre otra pregunta, informa del siguiente diálogo pendiente. `hashcod_connect` también informa de un diálogo pendiente. Las demás acciones esperan a que se resuelva; no se ejecutan detrás del diálogo.

Una persona puede responder directamente en la ventana visible. La siguiente llamada recupera el resultado pendiente antes de iniciar otra acción. Cada espera se limita a 10 segundos; si sigue pendiente, devuelve `operationPending:true`. Consulta `hashcod_connect` hasta que desaparezca `operationPending` antes de enviar la siguiente acción deseada; si hay un diálogo pendiente, primero debe responderse con `hashcod_dialog` o manualmente. No confirmes una operación sensible sin autorización para esa operación. El control respeta origen y pausa; los diálogos que aparezcan antes de conocer el estado de la conexión requieren intervención manual.

## Integración real de Exa

Se inspeccionaron `src/stdio.ts`, `package.json` y `LICENSE` del repositorio solicitado [exa-labs/exa-mcp-server](https://github.com/exa-labs/exa-mcp-server), referencia `e9c3b0126a3373eb1aeaca162e84d0791ff4c7f7` (7 de octubre de 2026). Se fija el paquete oficial `exa-mcp-server@3.4.2` en el lockfile y se ejecuta su entrada `dist/stdio.cjs` mediante `StdioClientTransport` del SDK MCP, siguiendo su arquitectura stdio. El código upstream se mantiene como dependencia MIT, con su licencia incluida en el paquete; no se copia ni modifica.

Exa aporta investigación web, no control del navegador ni acceso al backend de Hashcod. Cuando se habilita expresamente, se ofrecen las herramientas `exa_web_search_exa` y `exa_web_fetch_exa`, reenviando los esquemas del servidor oficial. Solo los argumentos de esas llamadas se envían a Exa; el puente no le envía capturas, cookies, almacenamiento ni sesiones automáticamente. No incluyas datos privados de la plataforma en una consulta externa.

## Pruebas

```sh
npm test
CHROMIUM_PATH=/ruta/a/chromium npm test
```

La segunda opción ejecuta además una prueba MCP completa con Chromium real, un origen local, delegación al puente, capturas privadas y pausa. La primera marca esa prueba como omitida si no se proporciona Chromium. El puente real de la aplicación tiene pruebas separadas en el repositorio.

No se implementa aquí acceso directo a bases de datos, archivos privados, secretos ni automatización de credenciales. Las capacidades futuras deben añadirse a herramientas explícitas del puente y conservar autorización del servidor.


### Hashcod Command workspace

The companion also exposes `hashcod_command_inspect`, `hashcod_command_prepare`, `hashcod_command_execute` and `hashcod_command_cancel`. Open it with `hashcod_open_tool({"tool":"command"})`, prepare a bounded `source`, then execute the returned `revision` once. Inspect the asynchronous `job` for its actual outcome; an accepted import may still await the normal UI overwrite confirmation. No code is compiled or trained by these tools.

Inspect returns block metadata by default. A single `language` plus integer `offset`/`limit` requests at most 12,000 UTF-16 units, only if a person enabled source reading for this opening. The tool cannot enable that switch. Account changes, failed identity verification, pause and other modals block access. See `docs/WEBMCP.md` for the complete flow and limitations. Update/rebuild this local companion to expose the new tools in existing MCP clients.
