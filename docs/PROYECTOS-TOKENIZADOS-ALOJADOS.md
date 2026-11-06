# Proyectos tokenizados alojados (ver y usar lo que se tokenizó)

Objetivo: que el proyecto que un usuario tokenizó con una constancia **se pueda abrir y usar** en una dirección https,
y que quien lo visite pueda comprobar que es exactamente lo que se registró. Sin eliminar nada de lo que existe.

## Estado del plan

| Paso | Qué | Estado |
|---|---|---|
| 1 | Diagnóstico y diseño (este documento) | **hecho** (5 nov 2026, 23:40 UTC) |
| 2 | Backend del modo A: archivos del proyecto verificados contra la constancia, límites, cuotas, API de cuenta | **hecho** (`constancia-projects.php`, API `mine/projects`; pruebas `tests/test_constancia_projects.php` y `tests/e2e/test_constancia_projects_http.js`, todo por https) |
| 3 | Servir el modo A desde el origen aislado `https://<proyecto>.p.hashcodcodespace.dev` | hecho: `constancia-project-serve.php`, bloque de sitio propio en Caddy, `caddy validate` en la construcción |
| 4 | «Publicar proyecto» en «Mis constancias» | hecho: `SealProject.jsx` en «Mis constancias» |
| 5 | Barra «Proyecto verificado HC-…» y «Ver proyecto» en `/verify` | hecho: tarjeta «Proyecto alojado» en `/verify` y `project` en el JSON público |
| 6 | Modo B: servidor de «Mis servidores» vinculado a la constancia | hecho: `constancia-server-links.php`, API `mine/servers`, «Servidor en vivo» en el panel y «Servidor del titular» en `/verify` |
| 7 | Seguridad, accesibilidad, documentación y CI | pendiente |
| 8 | Sellos de tiempo por https | **hecho en producción** (6 nov): valores por defecto `https://timestamp.sectigo.com` (principal) y `https://rfc3161.ai.moda` (sellos de **DigiCert** por https, independientes de Sectigo); un `http://` configurado en Railway se sube solo a https; curl solo admite https. Probado contra las autoridades reales: los dos sellos verifican su cadena con las raíces del sistema. Prueba: `tests/test_constancia_tsa_https.php` |
| 2b | Pruebas de constancias 100 % https: convertir los servidores de prueba que aún usan `http://127.0.0.1` (autoridad de sellado, calendario OTS, receptor de webhooks, plataforma en las pruebas HTTP, de accesibilidad y Chromium) a `tests/e2e/lib/https-front.js` y quitar la excepción temporal de la máquina local en `constanciaTsaHttps`, OTS y webhooks | hecho: todas las suites usan HTTPS (pasarela php-cgi, sin salto http interno); sin excepción http en TSA, OTS ni webhooks (el receptor de prueba es https://127.0.0.1) |

## Diagnóstico (5 nov 2026)

- **DNS en Cloudflare:** sí. `hashcodcodespace.dev` usa `carioca.ns.cloudflare.com` y `dante.ns.cloudflare.com`.
- **Fase 2 de «Mis servidores» (Cloudflare Tunnel): activa en producción.** `s1.hashcodcodespace.dev` existe, pasa por
  Cloudflare y responde 503. Es la respuesta que la plataforma pone en el borde cuando un servidor está pausado o
  desconectado, así que la plataforma ya creó ese registro por la API. Deduzco que `CLOUDFLARE_API_TOKEN`,
  `CLOUDFLARE_ACCOUNT_ID` y `CLOUDFLARE_ZONE_ID` están configuradas en Railway (no se pueden leer desde aquí).
- **No hay comodín DNS:** un subdominio inventado no existe (NXDOMAIN). El modo A necesita uno (ver «Configuración»).
- **Aislamiento ya existente:** ninguna cookie de la plataforma lleva atributo `Domain`, así que ningún subdominio las
  recibe. Además, el router rechaza toda llamada a `/api/*` que venga de un origen hermano (`Sec-Fetch-Site: same-site`
  u `Origin` de un subdominio → `403 sibling_origin`).
- **CI de constancias (`constancias.yml`):** la primera ejecución (42127099063) terminó en 3 s sin ejecutar ningún paso.
  GitHub no asignó máquina por el límite de minutos o facturación de Actions; no es un fallo de las pruebas, que pasan
  en local. Volverá a correr sola en cuanto haya minutos.

## Diseño

### Modo A: proyecto estático alojado por la plataforma

Para quien no tiene servidor propio: webs, demos, documentación, prototipos o resultados generados con IA.

1. **Subir solo lo tokenizado.** En «Mis constancias › Publicar proyecto» el usuario arrastra los archivos. El navegador
   calcula el SHA-512 de cada uno, y el servidor vuelve a calcularlo al recibirlo. **Solo se acepta un archivo si su
   SHA-512 está en la constancia**: es el `digest` si es de un archivo, o una hoja del manifiesto Merkle si es un lote.
   La ruta del archivo debe ser la del manifiesto. Así lo publicado es exactamente lo registrado.
2. **Quién y cuándo.** Solo el dueño de la constancia (`constanciaForAccount`), con la constancia vigente y la cuenta en
   Hashcod Pro. Las escrituras exigen el mismo origen (CSRF), igual que el resto de «Mis constancias». Si se revoca la
   constancia, el proyecto deja de servirse (410).
3. **Límites.** 200 archivos por proyecto (el máximo del lote), 25 MB por archivo, 100 MB por proyecto y 3 proyectos
   publicados por cuenta. Se ajustan por variable de entorno. Almacenamiento en el volumen persistente
   (`data_storage/projects/<número>/…`), con el nombre de cada archivo igual a su SHA-512: se deduplica y nada se
   sobrescribe.
4. **Dirección.** `https://<proyecto>.p.hashcodcodespace.dev`, donde `<proyecto>` es un nombre corto que elige el usuario
   (letras, números y guiones; reservados: `www`, `api`, `admin`, `s` seguido de número…). La constancia se puede abrir
   también como `https://hc-2026-000123.p.hashcodcodespace.dev`.
5. **Servir aislado.** El router reconoce el Host `*.p.<dominio>` y entra en un modo que **solo** sirve archivos del
   proyecto:
   - `index.html` por defecto y una página 404 propia, sin PHP del usuario ni ejecución en el servidor;
   - `Content-Security-Policy` con `sandbox allow-scripts allow-forms allow-popups`, `X-Content-Type-Options: nosniff`,
     `Cross-Origin-Resource-Policy: same-site` y `Referrer-Policy: no-referrer`;
   - nunca lee ni pone cookies de la plataforma, y `/api/*` responde 404 en ese Host.

   El JavaScript del proyecto se ejecuta en el navegador del visitante, en un origen que no comparte nada con la
   plataforma.
6. **Barra de verificación.** Un pequeño aviso fijo, plegable y accesible: «Proyecto verificado · HC-… · Ver
   constancia». Se inyecta solo en `index.html`, al final del `<body>`, y el visitante puede ocultarla. La página
   `/verify/HC-…` muestra «Ver proyecto ↗» cuando está publicado.

### Modo B: proyecto en vivo en el servidor del usuario

Para apps con backend, bases de datos o APIs: corren en el equipo del usuario y se publican con «Mis servidores» en
`https://s<n>.hashcodcodespace.dev` (Cloudflare Tunnel, ya activo).

- En la tarjeta del servidor: «Vincular a una constancia» (solo constancias vigentes de la misma cuenta).
- `/verify/HC-…` muestra «Proyecto en vivo ↗» y el estado del servidor (en línea o desconectado).
- La plataforma no puede probar que el código que corre en el servidor del usuario sea el tokenizado. Lo dice tal
  cual: «servidor declarado por el titular». Solo el modo A garantiza la coincidencia archivo a archivo.

## Lo que tienes que configurar tú (una vez, para el modo A)

Sin esto todo lo demás funciona y la herramienta dice «La publicación de proyectos aún no está activa en la
plataforma».

1. **Railway** (https://railway.com/dashboard › proyecto de la plataforma › servicio web › *Settings* › *Networking* ›
   *Custom Domain*): añade `*.p.hashcodcodespace.dev`. Railway muestra dos registros para crear, un `CNAME` para
   `*.p` y otro para `_acme-challenge.p`, con el que emite el certificado https del comodín.
2. **Cloudflare** (https://dash.cloudflare.com › `hashcodcodespace.dev` › *DNS* › *Records*): crea esos dos registros
   `CNAME` exactamente como los da Railway, en modo **DNS only** (nube gris). No hacen falta claves nuevas: la plataforma
   no usa la API de Cloudflare para el modo A.
3. **Variable en Railway** (opcional): `HASHCOD_PROJECTS_DOMAIN=p.hashcodcodespace.dev`. Es el valor por defecto
   (`p.` + el dominio de las constancias), así que solo hace falta si quieres otro.
4. **Volumen persistente** (ya en la lista de la hoja de ruta): Railway › *Volume* montado en
   `/var/www/html/data_storage`, para que los proyectos sobrevivan a los despliegues.

Alternativa de aislamiento máximo, con coste: un dominio propio solo para proyectos (como `github.io` frente a
`github.com`), por unos 10 US$ al año. No es necesario con la configuración de arriba.

## API de cuenta (paso 2)

- `GET /api/constancia/mine/projects`: proyectos de la cuenta, con archivos presentes y pendientes, la URL, el dominio
  y los límites.
- `POST /api/constancia/mine/projects` `{action: create|publish|unpublish|delete, number, slug?}`: mismo origen. Crear
  y publicar exigen Hashcod Pro. Crear exige que la constancia sea de la cuenta y esté vigente.
- `POST /api/constancia/mine/projects/file?number=HC-…&path=…`: el archivo como `application/octet-stream`. Exige
  mismo origen y Hashcod Pro, con un máximo de 600 subidas por hora y cuenta. Se acepta solo si su SHA-512 es el que
  registra la constancia para esa ruta (o el `digest`, si es de un solo archivo). Errores en español: no coincide,
  ruta no válida, fuera del manifiesto, tamaño o número máximo; 410 si la constancia está revocada.
- Límites por variable de entorno: `HASHCOD_PROJECT_MAX_FILES` (200), `HASHCOD_PROJECT_MAX_FILE_BYTES` (25 MB),
  `HASHCOD_PROJECT_MAX_BYTES` (100 MB), `HASHCOD_PROJECT_MAX_PER_ACCOUNT` (3).
- Almacenamiento: `data_storage/constancia/projects/blobs/<sha512>`, deduplicado y sin sobrescribir; tablas `projects`
  y `project_files`.

## Servir los proyectos (paso 3)

- `constancia-project-serve.php` responde **antes de cualquier código de la plataforma**: lo llaman en su primera línea
  `router.php` y `railway-router.php`. Si el `Host` no es `<slug>.p.<dominio>` (o `p.<dominio>`), sigue la plataforma
  como siempre. Si lo es, responde y termina: ninguna sesión, cookie ni puerta de la plataforma corre en ese origen.
- Caddy tiene un **bloque de sitio propio** para `*.p.<dominio>`. Así ninguna regla estática de la plataforma
  (favicon, `robots.txt`, `/components/…`, archivos `.js`) responde ahí, y todo llega a PHP. El bloque quita `Cookie`
  al entrar y `Set-Cookie` al salir. El `Dockerfile` ejecuta `caddy validate`: un Caddyfile inválido falla la
  construcción y el despliegue que funciona sigue en pie.
- Se sirve solo un proyecto `published` cuya constancia esté vigente. Si la constancia está revocada, responde 410 con
  página propia. Un nombre desconocido o un borrador da 404 con página propia. Si un archivo registrado falta del
  almacenamiento, responde 503 (nunca otros bytes).
- Cada archivo se lee del almacén por el SHA-512 registrado, con `Content-Type` según la extensión. `/` y las carpetas
  sirven `index.html`, y una carpeta sin barra final redirige (308). Sin `index.html`, `/` muestra la lista de
  archivos. Soporta `ETag` (304), `Repr-Digest: sha-512`, rangos de bytes (206/416) y `GET`, `HEAD` y `OPTIONS`.
- Cabeceras:
  - `Content-Security-Policy: sandbox allow-scripts allow-forms allow-popups … allow-downloads`, **sin
    `allow-same-origin`**: la página corre en un origen opaco, sin cookies ni `localStorage`, y no puede actuar como
    parte de la plataforma. Por eso lleva `Access-Control-Allow-Origin: *`, para que sus módulos y `fetch` propios
    funcionen.
  - `frame-ancestors 'self' https://<dominio>`, `nosniff`, `Referrer-Policy: no-referrer`, HSTS y
    `Permissions-Policy` sin cámara, micrófono ni ubicación.
  - `Hashcod-Constancia: <número>` y `Link: <https://<dominio>/verify/<número>>; rel="describedby"`.
- `/api/*` siempre da 404 en ese origen: la API de la plataforma no existe ahí, aunque lleguen cookies.
- Limitación conocida: un proyecto que dependa de `localStorage` o de cookies propias no los tendrá (origen opaco). Es
  el precio del aislamiento; el modo B (servidor propio) cubre esos casos.
- Pruebas: `tests/test_constancia_project_serve.php` (39 comprobaciones) y `tests/e2e/test_constancia_projects_http.js`
  (HTTPS de extremo a extremo con el `Host` del proyecto; Chromium confirma que el script del proyecto se ejecuta con
  origen `null` y sin acceso a almacenamiento ni cookies).

## «Publicar proyecto» en «Mis constancias» (paso 4)

- Cada constancia vigente de la cuenta tiene un botón **«Publicar como proyecto»**. Si ya tiene proyecto, el botón
  dice «Proyecto · publicado» o «Proyecto · borrador». Abre el panel `center-empty-state-build/SealProject.jsx`.
- **Dirección:** se propone a partir del nombre de la obra (sin tildes ni espacios). Se valida mientras se escribe con
  las mismas reglas que el servidor (longitud, guiones, nombres reservados) y muestra la vista previa
  `https://<slug>.p.<dominio>`.
- **Archivos:**
  - Se eligen con «Elegir archivos», «Elegir carpeta» o arrastrándolos.
  - Cada uno se comprueba **en el navegador** con SHA-512 contra lo que registra la constancia. La API devuelve
    `committed` (ruta y SHA-512) para eso.
  - Un archivo que no coincide **no se envía** y se explica por qué. Los que coinciden se suben uno a uno, con su
    progreso, y el servidor los vuelve a comprobar.
  - La lista de la constancia marca qué está subido y qué falta.
- **Acciones:** Publicar (con al menos un archivo), Retirar publicación, y Eliminar, con una confirmación en línea que
  recibe el foco. Al publicar aparece **«Ver proyecto ↗»**.
- **Estados:** carga, error con mensaje del servidor, vacío, móvil sin desbordes y movimiento reducido. Se usan los
  tokens `.htk-shell` / `.hst`. Los patrones se adaptaron de Watermelon UI (filas de subida con estado por archivo,
  confirmación destructiva en línea) y Beautiful UI (pastilla de estado y vista previa de la URL).
- **Pruebas:**
  - `tests/e2e/test_constancia_projects_ui.js`: Chromium sobre HTTPS, escritorio y móvil, con una carpeta que trae un
    archivo ajeno.
  - `tests/e2e/test_constancia_a11y.js`: ahora audita el formulario y el panel del proyecto.

## El proyecto en la verificación pública (paso 5)

- `/verify/<número>` muestra, justo debajo del estado, la tarjeta **«Proyecto alojado»**: la dirección
  `https://<slug>.p.<dominio>` y el botón **«Ver proyecto ↗»** (`target="_blank" rel="noopener noreferrer"`). Solo
  aparece si el proyecto está publicado y la constancia vigente. Si se retira el proyecto o se revoca la constancia,
  la tarjeta desaparece.
- El JSON público `/api/constancia/public/<número>` (y la verificación por lotes, que usa la misma vista) añade
  `project: {url, slug}` en el mismo caso. La función es `constanciaProjectPublic()`: si falla la base de datos, la
  verificación sigue y solo omite el proyecto.
- **Constancias privadas:** la tarjeta se muestra igual, solo con la dirección. Publicar un proyecto es la decisión del
  propio titular de hacer pública esa dirección. Nada más de una constancia privada (titular, obra, huellas) se revela
  por ello.
- **Sin barra inyectada en el proyecto:** los bytes del usuario se sirven intactos, que es lo que la constancia
  certifica. La conexión con la verificación va en cada respuesta del origen del proyecto, en la cabecera
  `Link: <…/verify/<número>>; rel="describedby"` y en `Hashcod-Constancia`, y en las páginas propias de ese origen
  (índice de archivos, 404, 410, 503), que enlazan a `/verify`.
- Sin scripts nuevos: la tarjeta es HTML con los tokens de `components/constancia-verify.css` (versión `?v=18`), en
  claro y oscuro, y apila el botón en el móvil.
- Pruebas: `tests/test_constancia_project_serve.php` (vista pública: publicado, borrador, revocado),
  `tests/e2e/test_constancia_projects_http.js` (JSON y página, que desaparece al retirarlo) y
  `tests/e2e/test_constancia_a11y.js` (`/verify` con proyecto en el móvil, claro y oscuro).

## Modo B: servidor del titular (paso 6)

- `constancia-server-links.php`, tabla `constancia_servers (number PK, node_id UNIQUE, owner_uid, created_at)`: un
  servidor por constancia y una constancia por servidor, ambos de la misma cuenta. Volver a vincular una constancia
  sustituye su servidor.
- API de cuenta:
  - `GET /api/constancia/mine/servers`: los servidores de la cuenta, con su estado, su dirección, si son públicos y a
    qué constancia están vinculados.
  - `POST {action: link|unlink, number, server}`: exige mismo origen y que la constancia sea de la cuenta; vincular
    exige además Hashcod Pro.
  - Se rechaza vincular una constancia revocada, un servidor ajeno o suspendido, o un servidor ya vinculado a otra
    constancia.
- En «Mis constancias», el panel del proyecto tiene la sección **«Servidor en vivo»** (`SealServerLink.jsx`), con
  carga, error, vacío («Aún no tienes servidores»), aviso si el servidor es privado y «Desvincular».
- `/verify` muestra la tarjeta **«Servidor del titular»**, en tono de aviso y no en el verde de «verificado». Lleva
  la dirección `https://s<n>.<dominio>`, si está en línea o desconectado, y el texto «Servidor declarado por el
  titular. Lo que sirve lo controla el titular y puede cambiar: esta constancia certifica la obra registrada, no lo
  que ese servidor muestre después». El JSON público añade `server: {url, online, declared: true}`.
- Solo se muestra mientras la constancia esté vigente y el servidor exista, sea de la misma cuenta, esté activo,
  dentro del plan y sea público. Si se pausa, se elimina, se hace privado o se revoca la constancia, desaparece solo.
- Pruebas: `tests/test_constancia_server_links.php` (14 comprobaciones) y `tests/e2e/test_constancia_projects_ui.js`
  (vincular desde el panel, verlo en `/verify` y en el JSON, desvincular).

