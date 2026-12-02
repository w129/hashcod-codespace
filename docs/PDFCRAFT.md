# PdfCraft: PDF y firma en OpencriptG

Menú **PDF → PdfCraft: leer, editar y firmar** de OpencriptG: [PdfCraft](https://github.com/storytold/pdfcraft) (MIT OR Apache-2.0),
lector y editor de PDF en Rust, integrado tal cual. Sirve para organizar, combinar, dividir, proteger, rellenar formularios, hacer OCR y
**firmar**. Corre en el navegador (WebAssembly) dentro de OpencriptG, en el panel y en la app de escritorio.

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
- **Enviar a una cuenta** (botón «Enviar» de la cabecera): manda **el PDF tal como está en PdfCraft en ese momento**, con los cambios
  aunque no se hayan guardado. OpencriptG le pide a la app que guarde (`window.pdfcraft.execute("file.save")`, con `?control`). En el
  navegador, guardar siempre entrega los bytes del documento actual (`pdfcraft:save`); esa copia es la que se envía y, además, queda
  en `codes/pdf/`. El diálogo se abre con ese documento ya elegido y el cursor en el buscador de cuentas: solo queda escoger la
  cuenta destinataria.
- **Firmar:**
  - **Fill & Sign:** firma o iniciales dibujadas, escritas o de imagen, texto, marcas y fecha.
  - **Sign with a Digital ID:** firma digital PAdES con un certificado `.p12`/`.pfx`.
- **Seguridad:** la ruta tiene su propia CSP (`/pdfcraft/`: `wasm-unsafe-eval`, worker del mismo origen, sin red externa) y caché de
  un día.

## PdfCraft en el Toolbook (página 1 del paginador)

Desde el 2 de diciembre de 2026, la página 1 del paginador del Toolbook abre PdfCraft dentro de la plataforma, para toda
cuenta con la plataforma activa (Pro o mes de prueba). La página 2 abre Hashcod Craft, que viene incluido con Hashcod Pro.

- `pdfcraft-app.php` sirve `/apps/pdfcraft/` desde `apps/pdfcraft` (el Dockerfile lo copia de `opencriptg-web/web/pdfcraft` y
  descomprime el `.wasm.gz`) detrás de `platformPeriodGuard`: sin sesión responde 403 y, si faltan los archivos, 503.
- La ventana (`center-empty-state-build/PdfcraftTool.jsx`) es un iframe con sandbox. **Ctrl+O** abre un PDF del equipo
  y **Ctrl+S** lo descarga; los botones del lienzo hacen lo mismo con el ratón.
- Prueba: `node tests/e2e/test_pager_craft_tools_browser.js` abre un PDF real, lo guarda y comprueba la descarga.

## Probado en local

PdfCraft arranca dentro de OpencriptG por la cadena completa (Caddy, puerta, OpencriptG en modo web). Abre un PDF del laboratorio,
muestra «Fill & Sign» con firma e iniciales, y lo guardado vuelve a `codes/pdf/`, donde «Enviar» lo propone.
