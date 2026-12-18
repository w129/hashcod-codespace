# Chat de IA de la página de comienzo

Al tocar una de las IA de la barra lateral (sección «Inteligencias artificiales» de `first-screen-branched-menu-build/SideNav.jsx`;
antes, la barra vertical flotante `components/ai-orbit.js`, que ya no se carga) se abre su
chat: una pantalla con la forma de la vista amplia del editor de código y el color característico de esa IA (sacado de su logo).

| IA | Proveedor y API | Clave |
| --- | --- | --- |
| Claude | Anthropic, Messages API | console.anthropic.com |
| ChatGPT | OpenAI, Chat Completions | platform.openai.com |
| Gemini | Google, API compatible con OpenAI | aistudio.google.com |
| Mistral | Mistral AI | console.mistral.ai |
| DeepSeek | DeepSeek | platform.deepseek.com |
| Grok | xAI | console.x.ai |
| Meta AI | Llama API (`/compat/v1`) | llama.developer.meta.com |
| Perplexity | Perplexity (con fuentes; sin herramientas) | perplexity.ai |
| Qwen | Alibaba Cloud Model Studio (DashScope internacional) | modelstudio.console.alibabacloud.com |
| Copilot | **GitHub Models** (Copilot no tiene API pública con clave): token de GitHub con permiso «Models» | github.com |

## Cómo funciona

- **La clave es de cada persona** y se guarda solo en su navegador (en la pestaña, o recordada si lo elige). Viaja en una cabecera
  (`X-Hashcod-Ai-Key`) hasta el **relevo de Hashcod** (`ai-relay/`, en Go), que la usa para esa petición y no la guarda ni la anota.
- **El relevo** va aparte de PHP (127.0.0.1:8095; Caddy le pasa `/api/ai-chat/*` sin comprimir para que la respuesta llegue en vivo):
  `php -S` atiende de a una petición y una respuesta larga detendría la plataforma. Antes de cada petición pregunta a PHP
  (`/api/ai-chat-gate`, `ai-chat-gate.php`) si hay una sesión: acceso abierto, cuenta con sesión, misma página (Origin) y como mucho
  90 peticiones por minuto. Solo habla con las 10 direcciones fijas de `ai-relay/providers.go`; el navegador no puede elegir otra.
- **Respuestas en vivo**: el relevo traduce el flujo de cada proveedor (Anthropic u OpenAI-compatible) a uno solo:
  `text`, `reasoning`, `tool`, `citations`, `usage`, `done`, `error`. Los errores del proveedor llegan con su estado y su mensaje real,
  más uno claro en español («La clave de Claude no es válida…»).
- **Modelos**: con la clave se pide la lista real al proveedor (`/api/ai-chat/models`); también se puede escribir el id de otro.
- **Agente** («Archivos del editor»): `list_files`, `read_file`, `write_file` y `edit_file` sobre los archivos reales del editor de código
  de la misma página (`ai-chat/editor-bridge.js`). Leer es automático; **crear o cambiar un archivo siempre espera tu aprobación**,
  viendo las diferencias línea por línea. Máximo 10 pasos por mensaje.
- **Medidor de contexto**: uso real que devuelve cada respuesta (o un cálculo aproximado antes de la primera) frente a la ventana
  aproximada del modelo.
- La conversación de cada IA se recuerda en el navegador; «Conversación nueva» la empieza de cero.

Componentes de IA de **KokonutUI** (MIT, kokonutui.com) adaptados a la plataforma: AI Input Selector (redactor), AI Model Selector,
AI Context Meter, AI State Loading y AI Tool Calls (pasos), AI Tool Approval + AI Diff Review (aprobar cambios), AI Inline Citations.

## Archivos

| Parte | Archivo |
| --- | --- |
| Relevo (Go) | `ai-relay/main.go`, `providers.go`, `stream.go`; pruebas `relay_test.go` |
| Puerta de sesión | `ai-chat-gate.php` (ruta en `router.php`) |
| Pantalla | `first-screen-branched-menu-build/ai-chat/AiChat.jsx`, `ai-chat.css` |
| Agente, cliente, diferencias | `ai-chat/agent.js`, `relay.js`, `diff.js`, `editor-bridge.js`, `providers.js` |
| Producción | `Dockerfile` (etapa `ai-relay-builder`), `docker-entrypoint.sh`, `Caddyfile` (`handle /api/ai-chat/*`) |

## Pruebas

- `cd ai-relay && go test ./...` — conversión de los flujos documentados, cuerpos de Anthropic/OpenAI, validación, errores.
- `node tests/e2e/test_ai_relay.js` — puerta de sesión y **errores reales** de los proveedores con una clave inválida; respuesta en vivo
  por trozos contra un servidor local con el formato documentado.
- `node tests/e2e/test_ai_chat_browser.js` — en Chromium: colores, claves rechazadas de verdad por Anthropic y Google, y el agente
  completo (listar, leer, editar con aprobación, rechazar) contra un proveedor local en formato OpenAI, porque sin una clave válida
  ningún proveedor responde.
- `node tests/test_ai_chat_diff.mjs` — diferencias por líneas.

Sin claves válidas no se ha visto una respuesta real de ningún proveedor: lo comprobado con ellos es la conexión, la clave rechazada y
el error. Copilot (GitHub Models) no se pudo comprobar desde el entorno de pruebas porque su red intercepta los hosts de GitHub.
