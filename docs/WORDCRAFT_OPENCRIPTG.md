# WordCraft en OpencriptG: documentos con el logotipo de OpencriptG

Menú **Documentos → WordCraft: escribir documentos** de OpencriptG (en el panel de administración y en la app de escritorio).
[WordCraft](https://github.com/storytold/wordcraft) (MIT OR Apache-2.0, ArtCraft) es un procesador de textos tipo Word escrito en Rust,
integrado tal cual. Corre en el navegador (WebAssembly) dentro de OpencriptG.

## Qué hace

- **Escribir y editar:** la app completa (cinta de opciones, estilos, tablas, imágenes, encabezados, revisión, comentarios…). Abre y
  guarda Word (`.docx`), ODT, RTF, Markdown y texto.
- **Cada hoja nueva lleva el logotipo de OpencriptG.** Al abrir la herramienta, y con el botón **Nueva hoja**, se abre
  `opencriptg-web/web/wordcraft-hoja/hoja-opencriptg.docx`: una página carta en blanco con el icono y el nombre de OpencriptG
  («OpencriptG by Hashcod») en el encabezado. El encabezado se repite en todas las páginas y sale en el PDF. El cursor empieza en el
  cuerpo: se puede escribir de inmediato.
- **Abrir del laboratorio:** cualquier documento de los resultados (`/api/outbox`). Si no tiene encabezado, OpencriptG le añade uno
  con el logotipo (Insertar › Encabezado › imagen, por el canal de control de la app). Si ya tiene uno (por ejemplo, porque se empezó
  en una hoja de OpencriptG) no se toca, para no duplicar el logotipo.
- **Guardar:** lo que WordCraft guarda o exporta llega a OpencriptG (`wordcraft:save`) y queda en `codes/word/` del laboratorio
  (`POST /api/word/save`).
- **Enviar a una cuenta** (botón «Enviar» de la cabecera, solo en el panel): manda el documento **tal como está en pantalla, en PDF**,
  con los cambios aunque no se hayan guardado. OpencriptG le pide a WordCraft que lo exporte (`window.wordcraft.execute("file.exportPdf")`);
  el PDF llega por `wordcraft:save`, se propone ya elegido en el diálogo y, al enviarlo, llega **solo al buzón de la cuenta elegida**
  (`POST /api/admin/inbox-send`, docs/INBOX.md). Una copia queda en `codes/word/`.

## Cómo está hecho

- **La app:** `opencriptg-web/web/wordcraft/` es la versión web oficial de la release v0.18.1
  (`wordcraft-web-0.18.1.zip`, SHA-256 `3daa7c2d1f209a7eeb2527fcefa3fe31e875848fb1970d68f54edae55fe0bc9f`), sin cambios. Solo el
  `<script>` en línea del `index.html` pasa a `inline-0.js` (la CSP no admite `'unsafe-inline'` en scripts) y el motor va comprimido
  (`.wasm.gz`, servido con `Content-Encoding: gzip`). Licencias y origen en `web/wordcraft/licenses/`.
- **El anfitrión:** `opencriptg-web/src/wordcraft.ts` (`WordCraftStudio`) la abre en un iframe del mismo origen con `?host=parent`
  (contrato `craft-web-host`, el mismo que PdfCraft). Ruta `/wordcraft/` con su propia CSP (`wasm-unsafe-eval`, sin red externa).
- **La hoja:** `opencriptg-web/tools/wordcraft-hoja/build.py` genera la hoja y `lockup.png` (el icono de `web/opencriptg-mark.png`
  teñido de negro, con «OpencriptG» y «by Hashcod» en Inter). Se vuelve a generar con `python3 tools/wordcraft-hoja/build.py`
  (Pillow, python-docx y la fuente Inter).

## Límites conocidos

- **Archivo › Nuevo** dentro de la propia WordCraft crea un documento en blanco de la app, sin logotipo: para una hoja con logotipo,
  usa **Nueva hoja** de OpencriptG.
- WordCraft necesita WebGPU o WebGL2 en el navegador. Sin ninguno de los dos, la ventana lo avisa.

## Probado en local

Por la cadena completa (Caddy, puerta del panel, OpencriptG en modo web, PHP y PostgreSQL):

- la hoja abre con el logotipo y se escribe con el teclado;
- «Enviar» crea el PDF y lo manda al buzón de una cuenta;
- un `.docx` del laboratorio sin encabezado recibe el logotipo al abrirse.
