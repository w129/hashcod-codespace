# OpencriptG en el panel de administración

El programa de escritorio **OpencriptG Desktop 10.1.0** (código en `opencriptg-web/`) corre dentro del contenedor de Railway en modo web y
se usa desde el panel: **/hashcod-admin → OpencriptG** (o directamente en `/admin/opencriptg/`). Es el mismo programa, con el mismo
diseño y las mismas herramientas que la versión de Windows: IDE y consola, catálogo de 10.100 códigos, EOC, DVC, IAD, CEV, CipherLine
(incluido el diseño con VectorCraft), Etiquetas, Documentos → Markdown, Registros (Univer), Reuniones, Convertidor de archivos,
buscador de la base de datos, etc.

## Cómo está montado

| Pieza | Dónde | Qué hace |
|---|---|---|
| Compilación | `Dockerfile`, etapa `opencriptg-builder` (Go 1.26) | Compila `opencriptg-web/cmd/desktop` a `/usr/local/bin/opencriptg-server`. El código no se copia a la web (`rm -rf /var/www/html/opencriptg-web`). |
| Proceso | `docker-entrypoint.sh` | Restaura la copia cifrada (ver «Datos») y arranca el servidor como `l8user` en `127.0.0.1:8090` (no es accesible desde fuera) con `OCG_WEB_BASE=/admin/opencriptg` y `OCG_WEB_ORIGIN=https://hashcodcodespace.dev`. Si se cae, se reinicia. Registro en `/tmp/l8-opencriptg.log`. |
| Puerta | `Caddyfile` (`handle /admin/opencriptg/*`) + `router.php` (`/api/admin/opencriptg-gate`) | Antes de **cada** petición, Caddy pregunta a PHP con `forward_auth`. PHP aplica `adminCredentialAuthorized()`, la misma comprobación que la página del panel (red autorizada + sesión o ticket de administrador). Sin permiso: 302 a `/` para páginas, 403 para el resto. Caddy quita las cookies de la plataforma antes de pasar la petición a OpencriptG. |
| Panel | `center-empty-state-build/admin/OpencriptgView.jsx` | Vista «OpencriptG» del menú: muestra el programa en un iframe del mismo origen (`admin-dashboard.php` añade `frame-src 'self'` a su CSP), con «Recargar» y «Abrir en pestaña nueva». |
| Code de acceso | OpencriptG | Además de la puerta del administrador, OpencriptG pide su archivo de acceso, como en el escritorio. |

## Modo web de OpencriptG (`opencriptg-web/cmd/desktop/web.go`)

- Las rutas de la interfaz llevan el prefijo público: el servidor añade `<meta name="ocg-base">` a `index.html` y reescribe sus
  `src`/`href`; la interfaz usa `ocgUrl()` para el resto (API, WASM, iframes de Univer y VectorCraft, Tesseract).
- Se aceptan peticiones con `Origin: https://hashcodcodespace.dev` (además del token de sesión de OpencriptG).
- No hay carpetas del servidor que abrir. «Guardar y abrir carpeta», «Carpeta» y las exportaciones devuelven un enlace de descarga
  de un solo uso (`__download`), y el navegador descarga el archivo en el equipo del administrador. Los avisos dicen «descargado en
  tu equipo».
- Se puede mostrar enmarcado por el panel (`frame-ancestors 'self'`); en el escritorio sigue siendo `'none'`.

## Datos

El espacio de trabajo y la base cifrada viven en `data_storage/opencriptg` (`descargas/` para lo exportado). El disco del contenedor
de Railway se borra en cada despliegue. Sin Railway Volume (de pago), `scripts/opencriptg-backup.php` guarda una copia cifrada en el
**almacén PostgreSQL compartido** de la plataforma (`HASHCOD_STATE_DATABASE_URL` o `HASHCOD_SEAL_DATABASE_URL`, tabla `hc_kv`, clave
`opencriptg/workspace-backup`), el mismo que ya guarda las claves y el estado de los usuarios en producción. Si ese almacén no está
configurado, la usa Supabase Storage (`opencriptg/workspace.ocgb`).

- `push` (cada 60 s, `OPENCRIPTG_BACKUP_INTERVAL`): si algo cambió, empaqueta el espacio de trabajo (sin `descargas/` ni temporales)
  y una copia coherente de la base SQLite (`VACUUM INTO`). Lo cifra con **AES-256-GCM** y lo guarda. Si nada cambió, no escribe nada.
- `pull` (al arrancar, antes que OpencriptG): si el espacio está vacío, lee la copia, la descifra y la restaura. Si ya hay datos (por
  ejemplo, con un Volume), no toca nada.
- La clave se deriva de la clave de datos de la plataforma (`L8_DATA_ENCRYPTION_KEY`, o la maestra del almacén de secretos). Hace falta
  cifrar aparte porque no todo el espacio de trabajo está cifrado (por ejemplo, los `codes/*.coffee` generados). **Si esa clave
  cambia, la copia ya no se puede descifrar** y OpencriptG arrancaría vacío.
- Se pierden, como mucho, los cambios del último minuto antes de un despliegue. Límite: 95 MB por copia.
- Registro: `/tmp/l8-opencriptg-backup.log`. Sin ningún destino configurado, no hace nada.

## Motores del Convertidor en el servidor

La imagen instala **FFmpeg, Pandoc, ImageMagick y Ghostscript** (apt), y Java ya estaba (motor Kotlin de OpencriptG). LibreOffice
y calibre no se instalan, por su tamaño: las conversiones que los necesitan aparecen atenuadas con el motivo.

## Velocidad de carga

- **Caché:** OpencriptG marca sus scripts y estilos con una huella (`?v=`, `initAssetVersion` en `web.go`) y el navegador los guarda sin
  caducidad (`private, immutable`); un despliegue nuevo cambia la huella. El resto (Univer, VectorCraft y su WASM de 43 MB, imágenes)
  se guarda un día. `index.html` y la API nunca se guardan (`no-store`). Caddy ya no fuerza `no-store` (solo lo pone si OpencriptG no
  dice nada) y comprime (`encode zstd gzip`): la primera apertura baja de 2 MB a unos 715 KB.
- **Puerta:** Caddy consulta `/api/admin/opencriptg-gate` en cada petición. Esa ruta tiene su propio límite (`opencriptg_gate`,
  1800 por minuto y por IP, en `security.php`), aparte del presupuesto compartido de la API (40 cada 10 s). Con el presupuesto
  compartido, la segunda apertura recibía 429 y la página se quedaba en negro.
- **Pantalla de carga:** `index.html` trae el logo y una barra de progreso dentro de `#root`, así que nunca se ve la pantalla negra.
- Medido en local con una red simulada de 20 Mbps: primera apertura 1,1 s, siguientes 0,7 s, Registros menos de 1 s, VectorCraft
  unos 20 s la primera vez (descarga 43 MB) y 1,4 s después.

## Límites de la versión web

- Caddy corta la lectura del cuerpo de una petición a los 30 s (`read_body`): las subidas muy grandes al Convertidor pueden fallar
  según la conexión. Las conversiones largas tienen hasta 5 minutos de respuesta en el proxy.
- Grabar audio en Reuniones usa el micrófono del navegador; la transcripción necesita un motor de voz (Izwi) accesible desde el
  servidor (`OCG_IZWI_URL`), que no viene instalado.

## Probar en local

```bash
HASHCOD_DESKTOP=1 HASHCOD_DESKTOP_ADMIN_TOKEN=<32+ caracteres> php -S 127.0.0.1:8001 router.php
OCG_WEB_BASE=/admin/opencriptg OCG_WEB_ORIGIN=http://127.0.0.1:8000 go run ./opencriptg-web/cmd/desktop -no-browser -port 8090 -workspace /tmp/ocg
PORT=8000 caddy run --config Caddyfile --adapter caddyfile
```

Con la cabecera `X-Hashcod-Desktop-Token` (el puente local de administrador), `/admin/opencriptg/` responde 200. Sin ella, 302 o 403.
