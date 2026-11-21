# Apps de ArtCraft en OpencriptG

Las 14 apps de ArtCraft (github.com/storytold, MIT OR Apache-2.0) se abren dentro de OpencriptG en el panel
(`/admin/opencriptg/` → menú **ArtCraft**), igual que PdfCraft (docs/PDFCRAFT.md): la app original, sin cambios,
en una ventana de la herramienta.

PhotoCraft · VectorCraft · FilmCraft · LightCraft · EffectCraft · DesignCraft · FigCraft · WordCraft · SoundCraft ·
DeckCraft · CADCraft · GridCraft · TextureCraft · Craft Anything.

## Cómo llegan a la imagen

`scripts/install-craft-apps.py` (etapa `figcraft-builder` del Dockerfile) descarga el zip web oficial de cada release
con versión y **SHA-256 fijados**: si un archivo no coincide, la construcción se para. Solo cambia dos cosas:

- los `<script>` escritos dentro de `index.html` pasan a `inline-N.js` (mismo orden y tipo), para cumplir la CSP de
  OpencriptG sin `'unsafe-inline'`;
- si un cargador en una subcarpeta busca `./snippets/` junto a sí (PhotoCraft 0.23.1: `app/photocraft-web.js`) y el zip
  solo la trae en la raíz, se copia allí; sin eso PhotoCraft se quedaba en «Loading PhotoCraft…»;
- los `.wasm` se guardan comprimidos (`.wasm.gz`); el servidor los entrega con `Content-Encoding: gzip`.

Quedan en `/opt/craft-apps/<app>/` con `apps.json`. Para actualizar una app: cambia versión y SHA-256 en `APPS`.
No van en el ejecutable de escritorio (unos 260 MB): solo en el modo web del panel (`OCG_CRAFT_DIR`).

## Servidor (opencriptg-web/cmd/desktop/craft.go)

| Ruta | Qué hace |
|---|---|
| `GET /craft/<app>/…` | archivos de la app; `index.html` sin caché, el resto 1 día; sin salir de su carpeta |
| `GET /api/craft/apps` | apps instaladas (`apps.json`) |
| `POST /api/craft/save?app=` | lo que la app guarda → `codes/craft/<app>/` del laboratorio (hasta 2 GB) |

## Laboratorio y «Enviar»

La ventana (`CraftStudio`, src/pdfcraft.ts) usa el contrato de anfitrión `craft-web-host` (`?host=parent`):
`<app>:ready/open/save/saved/dirty/failed`. Si la app anuncia `ready`:

- **Abrir del laboratorio**: abre en la app un resultado guardado del tipo que entiende;
- lo que la app guarda queda en el laboratorio y aparece en **Enviar** de todas las herramientas;
- **Enviar** manda el documento tal como está en la app en ese momento (`window.<app>.execute("file.save")`), a la cuenta elegida.

Una app que no anuncia `ready` funciona igual con su propio menú (abrir de tu equipo y guardar descargando); la ventana
lo indica y no ofrece abrir del laboratorio. Las versiones fijadas en la release actual que implementan el contrato se
detectan solas: no hay que tocar nada cuando una app lo añada en una release nueva.
