# Notas

Galería de notas al estilo Notion dentro de la plataforma, en el botón **Notas** del centro de la página de inicio (antes era
«Hashcod Command», que ahora se abre desde el menú lateral, el Centro de información y WebMCP). Cada código de Hashcod Send se
copia solo al portapapeles y se guarda en la nota privada **Códigos** de la cuenta.

## Piezas

```
navegador ──https──► Caddy ──forward_auth──► gateway de Rust 127.0.0.1:8002  (/api/notes-gate: sesión → cuenta + llave)
                      │
                      └─ /api/notes/* ──https, TLS mutuo──► motor en Go 127.0.0.1:8096
                                                              ├─ hashcod-notes-index (Rust): búsqueda BM25, diferencias, Markdown → bloques
                                                              ├─ codec hnseg (C, por cgo): formato de segmentos con CRC32C
                                                              ├─ NotesAudit (Java): verifica la cadena de hashes
                                                              ├─ hashcod-notes-export (C#, NativeAOT): .zip con Markdown y HTML
                                                              └─ yt-dlp: solo datos de un video (título, canal, miniatura)

Hashcod Send (finish) ──► gateway de Rust ──► ruta de Send en Rust (o PHP) ──► respuesta
                                  └─ con sesión: POST /api/notes/internal/code al motor (TLS mutuo, certificado del gateway)
```

| Pieza | Dónde | Qué hace |
|---|---|---|
| Interfaz | `center-empty-state-build/notes/` (TypeScript 7.1 + React) | Galería, editor por bloques, menú «/», búsqueda, historial, papelera. Pruebas con Bun (`bun test notes/`). |
| Puerta | `rust-gateway/src/notes.rs` | Abre la cookie de sesión, consulta Supabase y entrega a Caddy la cuenta opaca y su llave. |
| Motor | `notes-engine/` (Go) | Tabla versionada por cuenta, bandeja de salida, bus de eventos con DLQ, almacén en PostgreSQL o en disco. |
| Certificados | `scripts/notes-tls.sh` | CA de un solo uso en cada arranque; certificados del motor, de Caddy y del gateway; la clave de la CA se borra. |

## Texto sin HTML

El texto de un bloque se guarda como datos tipados, nunca como HTML:

```ts
type Span = { t: string; b?: true; i?: true; u?: true; s?: true; code?: true; color?: string; href?: string };
```

La interfaz pinta cada trozo creando elementos desde esos datos. Lo que el usuario escribe y parece HTML (`<i>x</i>`) se queda
como texto. El motor vuelve a validar al guardar: quita enlaces que no sean `https:`, `mailto:` o `#ancla` y colores fuera de la lista, y une
trozos con el mismo formato. Go, Rust y C# usan la misma forma.

## Bloques y opciones de página

Los mismos que el menú «/» de Notion, en sus tres grupos:

- **Básicos:** texto, página, lista de tareas, títulos 1–3, tabla (celdas de texto plano, hasta 100 × 20, con fila de
  encabezado), listas con viñetas y numerada, lista desplegable, cita, separador, enlace a una página y destacado.
- **Multimedia:** imagen, vídeo (YouTube/Vimeo al pulsar), audio, código, archivo y marcador web. Imagen, archivo y audio van
  dentro de la nota, cifrados, como data URL: imagen hasta 1,5 MB, archivo y audio hasta 4 000 000 caracteres (~3 MB), y la
  página entera hasta 8 MB. El archivo se descarga siempre como binario; el audio suena desde un `blob:` (el CSP permite
  `media-src 'self' blob:`).
- **Avanzados:** tabla de contenido, ecuación, títulos desplegables 1–3 y ruta de navegación.

Opciones de página (menú «⋯»): tipo de letra (predeterminada, serif o mono), texto pequeño, ancho completo, bloquear página
(solo lectura hasta desbloquearla), duplicar (las subpáginas quedan como enlaces a las originales) y nueva subpágina.

Iconos: Lucide (ISC) y el logo de Notion de Simple Icons (CC0), sacados de los datos de Iconify que muestra Icônes. Se guardan
como árboles tipados en `notes/iconData.ts` (sin HTML), generados con `scripts/notes-icons.py`. «Notion» es marca de Notion Labs.

Icono de página y de destacado, en los tres formatos del selector de Notion (`notes/IconPicker.tsx`):
- **Emoji:** los 1870 de Unicode ≤ 15.0 por grupos, con nombres y búsqueda en español e inglés (CLDR, de emojibase-data),
  tono de piel, recientes, «Aleatorio» e Intro para elegir el primero. Se guarda el emoji.
- **Iconos:** el set completo de Lucide (2293) en 10 colores, buscable en inglés o en español (casa → house). Se guarda
  `icon:<nombre>:<color>`.
- **Subir:** una imagen propia (PNG, JPG, WebP o GIF), recortada en cuadrado y reducida a WebP de 160 px como mucho. Se guarda
  como `data:image/…;base64,…` (16000 caracteres como mucho; nunca SVG).

El motor (`cleanIcon` en `notes-engine/model.go`) acepta solo esos tres formatos. La interfaz los pinta con `Glyph`
(`notes/glyph.tsx`) en la página, la barra lateral, la galería, la búsqueda, las rutas y los enlaces. Los conjuntos completos
(`notes/iconSets/`, generados con `scripts/notes-icon-sets.py`) se cargan aparte, solo al abrir su pestaña o al pintar un icono
de Lucide. La exportación pone el emoji en Markdown y la imagen en HTML. Un icono de Lucide sale como su nombre.

**Aún no:** bases de datos (tablas con propiedades, tablero, calendario), columnas, menciones dentro del texto, bloques
sincronizados, comentarios, IA e insertar páginas de otros sitios (el CSP no permite marcos de cualquier origen).

## Seguridad

- Solo https. El motor no escucha http; sin certificado de cliente de la CA local, la conexión TLS no se completa.
- El navegador nunca llega al motor con cabeceras propias: Caddy borra `X-Notes-Acct` y `X-Notes-Key` antes de preguntar a la
  puerta, y solo copia las que devuelve el gateway.
- El motor nunca ve el uid. La cuenta es `hex(HMAC(clave de datos, "hashcod-notes|acct|v1|"+uid))[:32]` y la llave
  `HMAC(clave de datos, "hashcod-notes|key|v1|"+uid)`. Cada cuenta cifra lo suyo con AES-256-GCM con su llave, que solo existe
  durante su petición.
- `/api/notes/internal/code` no existe desde fuera (Caddy responde 404) y el motor además exige el certificado `hashcod-gateway`;
  el de Caddy (`hashcod-caddy`) recibe 403.
- La puerta aplica las mismas reglas que tenía PHP: origen exacto de la plataforma, `X-Requested-With` en escrituras, 600
  peticiones por minuto por cuenta y, con `HASHCOD_REQUIRE_LOGIN` y clave de administrador de Supabase, la revalidación de la
  cuenta (baneada, borrada, otra época, ventana de invitado vencida, contraseña sin firma de recuperación), con caché de 600 s
  (`HASHCOD_AUTH_REVALIDATE_SECONDS`). Si Supabase no responde, deja pasar sin guardar en caché, como PHP.

## Puertos y variables

| Puerto | Servicio |
|---|---|
| 8001 | PHP (`php -S`) |
| 8002 | gateway de Rust (puerta de Notas y aviso de Send) |
| 8096 | motor de Notas (8097 es de la Consigna de OpencriptG) |

- `HASHCOD_NOTES_ENGINE` (gateway, por defecto `127.0.0.1:8096`) y `HASHCOD_NOTES_TLS_DIR` (gateway y Caddy, por defecto
  `data_storage/security/notes-tls`).
- `HASHCOD_STATE_DATABASE_URL`: con ella el motor usa PostgreSQL; sin ella, `data_storage/notes`.

## Límites (dichos claro)

- **Notas depende del gateway de Rust.** Con `HASHCOD_GATEWAY=0` o el gateway caído, Notas responde error y Send entrega el
  código igual, pero avisa «Notas no respondió». No hay vuelta a PHP para Notas.
- **Origen del secreto de la cookie.** Rust lee los secretos de las variables de entorno y de `/etc/secrets`, no de la bóveda
  local ni del almacén compartido de PHP. Si PHP generó `L8_ACCESS_GATE_COOKIE_SECRET` por su cuenta (bóveda o almacén), las
  cookies no abren en Rust y Notas queda cerrado (falla cerrado, no abierto). El gateway lo avisa una vez en su registro.
  Solución: definir `L8_ACCESS_GATE_COOKIE_SECRET` (≥ 32 caracteres) como variable de entorno en Railway. La clave de datos sigue
  el mismo orden que PHP: `L8_DATA_ENCRYPTION_KEY` o, si falta, la derivada de `L8_VAULT_MASTER_KEY`.
- La puerta en Rust no aplica las listas de IP bloqueadas que mantiene PHP; sí el origen, la sesión, Supabase y el límite por cuenta.
- Con clave de administrador de Supabase se asume, como en PHP, que la firma de recuperación está activa.
- El enlace con Supabase usa TLS clásico (rustls con *ring*); el salto al motor es local, TLS 1.3 mutuo.
- La exportación deja las imágenes como enlaces https y no copia archivos ni audios dentro del .zip: los nombra «(dentro de la nota)».
- yt-dlp solo lee los datos del video para el bloque; nunca descarga el video.
- Obscura (navegador sin interfaz para automatizar páginas) y TailRemote (escritorio remoto) no se integraron: no resuelven nada
  de Notas y añadirían superficie de ataque.

## Pruebas

```bash
cd notes-engine && go test -race ./...
```

```bash
cd rust-gateway && cargo test --release
```

```bash
cd center-empty-state-build && bun test notes/ && npx tsc -p notes/tsconfig.json
```

```bash
NODE_PATH=$(npm root -g) CADDY_BIN=<ruta a caddy> node tests/e2e/test_notes_engine.js
```

La última levanta Caddy real con los bloques del Caddyfile, el gateway, PHP y el motor; prueba la API, Hashcod Send → Códigos,
el motor caído y la interfaz en Chromium (claro, oscuro y móvil). `NOTES_TEST_PG=postgres://…` repite con PostgreSQL;
`NOTES_E2E_UI=0` salta la parte del navegador.
