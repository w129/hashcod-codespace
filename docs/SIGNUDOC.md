# PdfCraft y SignuDoc: PDF y firma en OpencriptG

Dos apps abiertas, integradas tal cual, en el menú **PDF** de OpencriptG:

| Herramienta | Qué es | Dónde corre |
|---|---|---|
| **PdfCraft: leer, editar y firmar** | [PdfCraft](https://github.com/storytold/pdfcraft) (MIT OR Apache-2.0), lector y editor de PDF en Rust: organizar, combinar, dividir, proteger, rellenar formularios, OCR y **firmar**. | En el navegador (WebAssembly), dentro de OpencriptG. También en la app de escritorio. |
| **SignuDoc: enviar a firmar** | [SignuDoc](https://github.com/NYLLON-SOFTWARE/SignuDoc) (MIT), firma electrónica para enviar documentos a otras personas: firmantes en orden, campos, enlaces de firma, PDF sellado (PAdES) y certificado de auditoría. | Servicio propio dentro del contenedor de la plataforma, en su propio dominio. Solo en el panel. |

## PdfCraft

- **Compilación:** se compila sin cambios desde `apps/pdfcraft-web` (y `apps/pdfcraft-ocr-worker`) a `wasm32` con `wasm-bindgen` 0.2.129.
  El resultado está en `opencriptg-web/web/pdfcraft/`: el WASM va comprimido (`.wasm.gz`, 21,5 MB) y el servidor lo sirve con
  `Content-Encoding: gzip`. Al lado van los modelos de OCR (`models/`, de `cargo xtask models`, CC BY-SA 4.0) y las licencias
  (`licenses/`, con el commit de origen). La página (`index.html` + `boot.js` + `worker-loader.js`) hace lo mismo que la que genera
  `trunk`.
- **Integración:** `opencriptg-web/src/pdfcraft.ts` abre la app en un iframe del mismo origen con `?host=parent`, el contrato
  `craft-web-host` de la propia PdfCraft:
  - **Abrir del laboratorio:** cualquier PDF de los resultados (`/api/outbox`) se le envía con `pdfcraft:open`.
  - **Guardar:** lo que PdfCraft guarda (Guardar, Guardar como, Exportar) llega como `pdfcraft:save`. Se guarda en `codes/pdf/` del
    laboratorio (`POST /api/pdf/save`, `cmd/desktop/pdfcraft.go`) y se le confirma con `pdfcraft:saved`. Después se puede descargar o
    mandar a una cuenta con «Enviar».
- **Firmar:**
  - **Fill & Sign:** firma o iniciales dibujadas, escritas o de imagen, texto, marcas y fecha.
  - **Sign with a Digital ID:** firma digital PAdES con un certificado `.p12`/`.pfx`.
- **Seguridad:** la ruta tiene su propia CSP (`/pdfcraft/`: `wasm-unsafe-eval`, worker del mismo origen, sin red externa) y caché de
  un día.

## SignuDoc

- **Compilación:** la etapa `signudoc-builder` del `Dockerfile` (Node 24.22.2) baja SignuDoc en un commit fijado (`SIGNUDOC_COMMIT`)
  y le pone `signudoc/overlay/`. Luego hace `npm ci` y `next build` en modo autónomo, y copia el resultado a `/opt/signudoc` con su Node
  en `/opt/node24`.
- **Lo único que se le añade** (`signudoc/overlay/`), sin tocar su lógica:
  - `src/lib/services/storage/supabase.ts`: una tercera opción de almacenamiento, junto a las suyas (disco y Vercel Blob), con
    `STORAGE_DRIVER=supabase`. Bucket privado, `keepExisting` atómico y lectura en flujo.
  - `driver.ts` y `storage.ts`: tres líneas para elegir esa opción.
  - `next.config.ts`: `output: "standalone"` cuando `NEXT_OUTPUT=standalone`.
- **Arranque** (`docker-entrypoint.sh` + `scripts/signudoc-env.php` + `signudoc-lib.php`): corre como `l8user` en `127.0.0.1:3100`
  y se reinicia si se cae. Registro en `/tmp/l8-signudoc.log`.
  - **Base de datos:** «signudoc», en el mismo PostgreSQL de la plataforma (`HASHCOD_STATE_DATABASE_URL` /
    `HASHCOD_SEAL_DATABASE_URL`). Se crea si falta y sus migraciones se aplican en cada arranque.
  - **Documentos:** en Supabase Storage (bucket privado `signudoc`), con las credenciales que ya usa la plataforma (`SUPABASE_URL` o
    el proyecto de las cuentas).
  - **Secretos:** las sesiones (`BETTER_AUTH_SECRET`) y el token de la primera configuración (`SETUP_TOKEN`) se derivan de la clave de
    datos de la plataforma. Son estables entre despliegues.
  - **Desactivarlo:** `SIGNUDOC=off`.
- **Dominio** (`Caddyfile`): SignuDoc vive en la raíz de su propio dominio, porque sus rutas son absolutas. Por defecto es
  `firmar.hashcodcodespace.dev`; se cambia con `SIGNUDOC_HOST`. Es pública a propósito: los firmantes abren su enlace sin cuenta de la
  plataforma, y SignuDoc pone sus propias cuentas y comprobaciones. Las cookies de la plataforma no le llegan (no son de subdominio).
- **En OpencriptG** (menú PDF → SignuDoc): `GET /api/admin/signudoc` (solo administradores) muestra si está en marcha, su dirección,
  el correo y el almacenamiento, y el token de la primera configuración mientras siga pendiente. Tiene botones para abrir SignuDoc,
  descargar un PDF del laboratorio para subirlo y firmar uno mismo con PdfCraft.

### Lo que hay que hacer una vez en Railway

1. **Dominio:** en el servicio, *Settings → Networking → Custom Domain*, añade `firmar.hashcodcodespace.dev` (u otro y pon
   `SIGNUDOC_HOST`). En tu DNS, crea el CNAME que te indique Railway.
2. **Correo** (para que los firmantes reciban su enlace): crea una clave en [Resend](https://resend.com) (gratis, 100 correos al día) y
   añádela como variable `RESEND_API_KEY`. Sin ella SignuDoc funciona, pero no puede enviar sobres por correo. La firma «embebida» de
   su API (`"delivery": "embedded"`) sí funciona sin correo.
3. **Primera configuración:** abre SignuDoc (desde OpencriptG, menú PDF → SignuDoc) y crea la organización y tu cuenta de
   administrador con el token que muestra OpencriptG.

### Coste

SignuDoc es un servidor Node más en el mismo contenedor: unos 150–250 MB de RAM en Railway. Sus documentos ocupan Supabase Storage,
que da 1 GB gratis.

## Probado en local

- **PdfCraft:** arranca dentro de OpencriptG por la cadena completa (Caddy, puerta, OpencriptG en modo web). Abre un PDF del
  laboratorio, muestra «Fill & Sign» con firma e iniciales, y lo guardado vuelve a `codes/pdf/`, donde «Enviar» lo propone.
- **SignuDoc:** compilado con el añadido y en modo autónomo. Aplica sus 35 migraciones en su propia base, hace la primera
  configuración con token y crea un sobre. Su PDF y su miniatura se guardaron en el bucket privado del Supabase Storage simulado, y el
  paso «Colocar campos» lo volvió a leer de ahí. Caddy enruta su dominio y el estado solo lo ve el administrador.
- **No probado:** la construcción de la imagen Docker completa (aquí no hay servidor de Docker; cada paso de la etapa se repitió a
  mano) y el envío por correo (necesita la clave de Resend).
