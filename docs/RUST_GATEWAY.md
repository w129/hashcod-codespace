# Servidor en Rust delante de PHP (`rust-gateway/`)

Parte de la migración por rendimiento y costo (docs/PERFORMANCE.md): el backend pasa de PHP a Rust ruta por ruta, sin cambiar
lo que se ve ni lo que responde cada ruta.

## Cómo funciona

```
Caddy :PORT ──► hashcod-gateway 127.0.0.1:8002 (Rust) ──► php -S 127.0.0.1:8001
                     │
                     └─ rutas ya migradas: las responde Rust (src/routes.rs)
```

- Caddy manda al gateway lo que antes mandaba a PHP en su bloque general. Si el gateway no acepta la conexión, Caddy prueba PHP
  directamente (`lb_policy first`): solo cambia de destino cuando la conexión falla, antes de enviar nada, así que ninguna
  petición se ejecuta dos veces y una caída del gateway nunca deja la plataforma sin servicio.
- Lo que no está migrado pasa a PHP sin cambios: método, ruta, consulta, cabeceras (incluido `Host` y las `X-L8-Railway-*` que
  pone Caddy) y cuerpo, en flujo en ambos sentidos. Solo se quitan las cabeceras de un salto (`Connection`, `Transfer-Encoding`…).
- PHP sigue viendo la conexión desde 127.0.0.1, como antes.
- `HASHCOD_GATEWAY=0` en Railway lo apaga (todo va a PHP como antes, salvo Notas, que queda cerrado).

## Medido (local)

- Respuestas idénticas con y sin gateway en `/`, `/index.php`, `/l8/`, rutas 404, `/api/*` con 403, archivos estáticos, `POST`
  con cuerpo y `HEAD` (salvo los valores que PHP genera en cada petición: nonce de la CSP e identificador de petición).
- Costo: unos 0,6 ms por petición en el p50 y unos 4 MB de memoria.

## La base común (`src/core/`)

Cada archivo copia un archivo de PHP y se prueba contra él (las pruebas arrancan `php -S router.php` sobre una copia de la app
y comparan estado, cabeceras, cuerpo y los archivos que quedan en `data_storage/`):

| Rust | PHP |
|---|---|
| `env.rs` | `envValue`, `secretGet` y la bóveda cifrada (`secrets.php`) |
| `security.rs` | `security.php`: cabeceras y CSP, CORS, IP del cliente, bloqueos, límites de tasa, `securityBootstrap` |
| `auth.rs` | `mldsa-access.php` (origen, cookies), la cookie de visitante, `hashcodAuthSession`, la cookie del plazo |
| `hcs.rs` | `hashcod-shared-cloud.php`: la llamada a la edge function de Supabase (`hcsCall`), `hcsBody`, `hcsForwardResponse` |
| `gates.rs` | lo que hace `router.php` antes de cada ruta (TRACE, puerta VPN, deuda RaaS, orígenes hermanos, la guarda del plazo, el permiso PQC, `securityBootstrap('web')`) |

Cuando un paso no se puede reproducir igual (Redis o PostgreSQL compartidos, una consulta externa, un secreto que solo PHP
puede leer o generar), devuelve `Step::Php` antes de escribir nada, y la petición entera va a PHP sin cambios. Por eso una
ruta portada nunca responde distinto de PHP: o responde igual, o la responde PHP.

`HASHCOD_RUST_ROUTES_OFF` apaga rutas sin tocar el código: `all`, o una lista de rutas separadas por comas.

## Migrar una ruta

1. Escribir el manejador en `src/routes/<nombre>.rs` y registrarlo en `route_for` de `src/routes.rs`.
2. Añadir pruebas que comparen su respuesta con la de PHP para las mismas peticiones (estado, cabeceras, cuerpo y archivos).
3. `cargo test --release` (también corre al construir la imagen; ahí no hay PHP y las pruebas de paridad se saltan).

## Rutas ya en Rust

| Ruta | Antes | Ahora |
|---|---|---|
| `/api/speedtest` (velocidad de internet) | Cada bajada (hasta 25 MB) o subida (hasta 16 MB) ocupaba el único proceso de PHP mientras duraba. Medido en local: la página de inicio tardó 2,7 s en responder durante una medición de 20 MB. | Los bytes van por Rust; PHP solo responde antes una comprobación (`?ping=1` con la misma petición: origen, cabeceras, bloqueos y el límite de 40 por minuto). Misma medición: la página de inicio responde en 6 ms. |
| `/api/pdf-extract` y `/api/pdf-extract/status` (extractor de PDF, motor Java OpenDataLoader) | PHP lanzaba `java -jar` y esperaba al motor (medio segundo en un PDF pequeño, hasta 60 s en uno grande) en su único proceso; todos los demás esperaban detrás. | Rust lanza el mismo motor Java con los mismos argumentos y PHP queda libre; PHP solo responde antes una comprobación con la misma petición (`/api/pdf-extract/gate`: todos los controles de api.php). El JVM arranca con un archivo de clases compartidas hecho al construir la imagen (`OPENDATALOADER_JVM_OPTS`): medido en local, de unos 500 a 330 ms por PDF. Un análisis a la vez, como antes. Respuestas idénticas a PHP: `tests/test_pdf_extract_gateway.php`. |

| Lote 1 (33 rutas): `/api/platform-visits`, `/api/platform-journal`, `/api/platform-peak`, `/api/platform-habit`, `/api/platform-raas`, `/api/raas-debt`, `/api/ussd/config`, `/api/ussd/vincular`, `/api/platform-period`, `/api/policy-consent`, `/api/platform-requests`, `/api/platform-auth?action=session`, `/api/ai-chat-gate`, `/api/account-qr`, `/api/platform-invite`, `/api/hashcod-shared-state`, `/api/hashcod-shared-files`, `/api/hashcod-shared-text-editor`, `/api/hashcod-shared-storage`, `/api/hashcod-builder`, `/api/hashcod-builder-review`, `/api/hashcod-coupon`, `/api/entry-product-editor`, `/health/live`, `/api/tokens/*`, `/api/inbox`, `/api/device-usage`, `/api/hashcod-text-editor`, `/api/neural/*`, `/api/vpn-gate` | Todas pasaban por el único proceso de PHP; `/api/platform-period` y las de la nube compartida esperaban a Supabase con ese proceso ocupado, así que una respuesta lenta de Supabase frenaba las páginas de todos. | Rust las atiende a la vez, sin pasar por PHP. Las llamadas a Supabase ya no bloquean a nadie. |

| Lote 2 (~35 rutas): `/api/platform-subscription`, `/api/hfm-qr`, `/api/hashcod-file-code`, `/api/files-cli`, `/npm/hashcod-files.tgz`, `/api/hatch-share`, `/api/toolbook`, `/api/toolbook/avatar`, `/api/gitdock`, `/gitdock/*` (salvo `/gitdock/api/ws`, que va al relevo en Go), `/api/twindesk`, `/api/agents*`, `/api/forms-library/*`, `/api/drawdb-share/gists*`, `/api/hashcod-craft`, `/api/repo/tree`, `/api/repo/file`, `/api/prs/*`, `/api/backend-runtime/*`, `/api/platform/state`, `/api/session/state`, `/api/file/get/*`, `/api/ai-access*`, `/api/admin-device/status`, `/api/markdown-tools`, `/health/ready`, `/health/startup`, `/api/cloudflare/turnstile/config`, más acciones de `/api/platform-auth` | Igual: el único proceso de PHP; las rutas que caían en `api.php` cargaban además miles de líneas antes de responder. | Rust, con el preámbulo de `api.php` copiado (`core/api_php.rs`, incluida la compresión gzip/deflate de `ob_gzhandler`). |

| Lote 3 (~60 rutas): `/api/constancia/ledger-head`, `/api/constancia/public/*`, `/api/constancia/mine*` (lecturas), `/.well-known/did.json`, `/constancias`, `/verificar-lote`, `/verificar-manifiesto`, `/integraciones`, `/transparencia`, `/verify/HC-*` (no encontrada), `/badge/HC-*.svg`, `/vocab/digital-source-type`, `/sdk/*`, `/.well-known/*`, `/manual.pdf`, `/legal/*.pdf`, `/docs/*`, `/google*.html`, `/hfm/preview`, `/validar`, `/skills-editor`, `/twindesk/pair/*`, `/twindesk/app.apk`, `/instalador-apk*`, `/figcraft`, `/download-local-version`, `/json/opencriptg`, `/_cron/*` (rechazos), `/apps/{bash,pdfcraft,wordcraft,ocr,builder,pi,opencode,drawdb}/*`, `/builder-review/*`, `/jupyter/*` | El único proceso de PHP, y para las constancias además abrir SQLite y verificar firmas en cada visita. | Rust lee la misma base SQLite (rusqlite, compilada dentro del binario) y los mismos archivos. Las páginas fuera de `/api/` corren ellas mismas los pasos del router (`self_prelude`). |

| Lote 4 (~70 rutas): `/api/platform-auth` (resto de acciones salvo pq-*), `/api/auth/*` (cuentas heredadas), `/api/hashcod/keys*`, `/api/hashcod-file-vault*`, `/api/hashcod-file-text`, `/api/hashcod-send`, `/api/pdf-launch`, `/api/hashcod-cloud`, `/api/hashcod-sync`, `/api/hashcod-comments`, `/ussd`, `/sms`, `/api/pro/cedula`, `/c/<código>.<firma>`, `/servidor/*`, `/denunciar`, `/api/issue-tickets`, `/api/upload`, `/api/file/upload`, `/api/gateway/*`, `/api/cloudflare*`, `/api/opencrypt*`, `/api/do/*`, y el panel de administración (`/api/admin/*`, `/hashcod-admin`) | El único proceso de PHP; Supabase, S3 y los webhooks con ese proceso ocupado. | Rust, con clientes HTTPS para GoTrue, Supabase Storage/REST, S3 (SigV4) y FileCodeBox, y la sesión de administrador copiada de `admin-device.php`. |

| `/api/notes-gate` (puerta de Notas, `src/notes.rs`) | `notes-gate.php`: cada petición a Notas ocupaba un proceso de PHP para leer la cookie. | La responde Rust: misma cookie sellada, mismas reglas de Supabase y misma caché; Caddy la llama con `forward_auth 127.0.0.1:8002`. `notes-gate.php` y `notes-lib.php` se borraron. |
| `/api/hashcod-send` (solo `action: finish` en JSON) | PHP guardaba el código en Notas con `notes-lib.php`. | Send responde como siempre (su ruta en Rust, `routes/hashcod_send.rs`, o PHP si esa lo devuelve); el gateway lee esa respuesta y, con sesión, guarda el código en el motor por TLS mutuo y añade `savedToNotes` y `notesReason`. El resto de Send pasa sin tocar. |

`speedtest-api.php` sigue siendo quien decide quién puede medir, y sigue atendiendo `?ping=1`, los tamaños no válidos y la
versión local sin gateway.

Notas no tiene vuelta a PHP: con `HASHCOD_GATEWAY=0` o sin gateway, Notas queda cerrado (ver docs/NOTES.md, «Límites»).
