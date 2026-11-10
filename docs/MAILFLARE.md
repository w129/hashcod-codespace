# Correo de la plataforma: Mailflare (`<usuario>@hashcodcodespace.dev`)

El botón **Mailflare** (`#d5MailflareTrigger`, a la derecha de Ubuntu, con el logo del proyecto) abre
`center-empty-state-build/MailflareTool.jsx`. El correo lo gestiona [Mailflare](https://github.com/hieunc229/mailflare)
(AGPL-3.0) **tal cual, sin cambios**: corre como su propio servicio en `https://mail.hashcodcodespace.dev` y todo el correo de
`@hashcodcodespace.dev` llega allí por Cloudflare Email Routing.

## Piezas
| Pieza | Dónde | Qué es |
|---|---|---|
| Servicio Mailflare | Railway, servicio nuevo `mailflare` | `mailflare-service/Dockerfile`: descarga el commit fijado de Mailflare (`MAILFLARE_COMMIT`) y ejecuta **su propio Dockerfile** sin cambios. Datos (SQLite, mensajes, adjuntos, copias) en un volumen en `/data`. |
| Relay de entrada | Cloudflare Workers (gratis) | `deploy/cloudflare-email-relay` del repositorio de Mailflare, sin cambios. Recibe cada correo de Email Routing y lo entrega firmado (HMAC) a `/api/inbound`. Se publica con el nombre **`mailflare`**, porque Mailflare crea las reglas de Email Routing apuntando a un Worker con ese nombre (`getEmailWorkerName()`). |
| Envío | Resend (gratis, 3.000/mes) por SMTP | `SMTP_URL=smtps://resend:<API key>@smtp.resend.com:465`. |
| Plataforma | `/api/mailflare` (`mailflare-api.php`, `mailflare-lib.php`) | Estado del servicio, la dirección de la cuenta y, con licencia, su alta automática por la API de administración de Mailflare. |

Mailflare no deja que otro sitio lo muestre dentro de un marco (`X-Frame-Options: SAMEORIGIN`), así que el panel de la
plataforma abre la bandeja en su propia pestaña.

## Licencia de Mailflare
Sin licencia: la cuenta de administrador puede tener sus buzones (`emil@`, `soporte@`…), creados en Mailflare. Para crear una
cuenta a **cada** usuario de la plataforma, Mailflare exige una licencia **Pro o Team** (Admin → Licenses). Con ella y
`MAILFLARE_ADMIN_KEY`, cada cuenta crea su `<usuario>@hashcodcodespace.dev` desde el panel; la contraseña va directa a Mailflare
y la plataforma no la guarda. Sin licencia, el panel lo explica y lleva a Mailflare.

## Puesta en marcha (una vez)
1. **Railway → New → GitHub Repo → este repositorio** (servicio nuevo, llámalo `mailflare`).
   - Settings → *Config-as-code*: `mailflare-service/railway.json` (Dockerfile, 1 réplica, salud en `/api/setup/status`,
     solo se reconstruye cuando cambia `mailflare-service/`).
   - **Volume** montado en `/data`.
   - Variables: `APP_URL=https://mail.hashcodcodespace.dev`, `SMTP_INBOUND_PORT=0`, `INBOUND_WEBHOOK_SECRET=<64 caracteres
     aleatorios>`, `INBOUND_REQUIRE_SIGNED_HEADERS=1`, `SMTP_URL=smtps://resend:<API key de Resend>@smtp.resend.com:465`,
     `CF_ACCOUNT_ID=<id de la cuenta de Cloudflare>`, `CF_TOKEN=<token con DNS Edit + Email Routing Edit en la zona>`,
     `RAILWAY_RUN_UID=0` (el volumen de Railway es de root).
   - Settings → Networking → dominio propio `mail.hashcodcodespace.dev` (Railway da el CNAME para Cloudflare).
2. **Relay en Cloudflare** (desde PowerShell, cada línea por separado):
   `git clone https://github.com/hieunc229/mailflare.git` · `cd mailflare\deploy\cloudflare-email-relay` · `npm install` ·
   `npx wrangler login` · `npx wrangler deploy --name mailflare` · `npx wrangler secret put MAILFLARE_URL --name mailflare`
   (`https://mail.hashcodcodespace.dev`) · `npx wrangler secret put INBOUND_WEBHOOK_SECRET --name mailflare` (el mismo valor
   que en Railway).
3. **Abrir `https://mail.hashcodcodespace.dev/setup`**: dominio `hashcodcodespace.dev` con DNS (Mailflare configura Email
   Routing). Avisará de que el MX actual es de Google: al reemplazarlo, **Google Workspace deja de recibir** en este dominio
   (decisión tomada). Crear la cuenta de administrador.
4. Cloudflare → Email Routing → *Catch-all* → **Send to a Worker** → `mailflare`.
5. Opcional, para el alta automática (con licencia): Mailflare → Admin → API keys → clave con `accounts` y `domains` →
   variable `MAILFLARE_ADMIN_KEY` en el servicio **principal** de la plataforma. `MAILFLARE_URL` y `MAILFLARE_DOMAIN` ya tienen
   los valores por defecto correctos.

## Pruebas
`node tests/e2e/test_mailflare_tool.js` (HTTPS, Chromium, escritorio y móvil) con el sustituto
`tests/fixtures/mailflare-fake.php`; con `MAILFLARE_REAL_URL` y `MAILFLARE_REAL_KEY` usa un Mailflare real. Se probó con el
Mailflare real (commit fijado, `npm run build:node`, `node dist/server.mjs`, igual que la imagen): instalación por `/setup`,
dominio, buzón `emil@`, un correo entrante firmado exactamente como el relay (aceptado; firma falsa → 401) que apareció en
la bandeja, clave de API (dominio encontrado; cuentas → 403 «Pro or Team license») y el panel de la plataforma contra él.
