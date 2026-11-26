# WordCraft en OpencriptG: documentos con el logotipo de OpencriptG

Menú **Documentos → WordCraft: escribir documentos** de OpencriptG (en el panel de administración y en la app de escritorio).
[WordCraft](https://github.com/storytold/wordcraft) (MIT OR Apache-2.0, ArtCraft) es un procesador de textos tipo Word escrito en Rust,
integrado tal cual. Corre en el navegador (WebAssembly) dentro de OpencriptG.

## Qué hace

- **Escribir y editar:** la app completa (cinta de opciones, estilos, tablas, imágenes, encabezados, revisión, comentarios…). Abre y
  guarda Word (`.docx`), ODT, RTF, Markdown y texto.
- **El logotipo de OpencriptG sale siempre, en el encabezado de todo documento:**
  - al abrir la herramienta y con **Nueva hoja** se abre `opencriptg-web/web/wordcraft-hoja/hoja-opencriptg.docx`: una página carta en
    blanco con el icono y el nombre («OpencriptG by Hashcod») en el encabezado;
  - OpencriptG vigila los documentos abiertos en WordCraft (`view.switchWindows`, cada 1,5 s). Cualquier documento nuevo —**Archivo ›
    Nuevo** de la propia app, sus plantillas (carta, currículum, informe…), uno del laboratorio o uno abierto desde el equipo— se revisa:
    a cada encabezado que no lleve el logotipo se le pone arriba (lo que ya tenía queda debajo), y si no tiene encabezado se le crea;
  - el documento activo se vuelve a revisar cada ~6 s y siempre justo antes de «Enviar»: si alguien borra el logotipo, vuelve.
  - La marca es el texto alternativo `OpencriptG` de la imagen (`document.paragraph` con `story: {part}` la deja ver), así que un
    documento que ya lo lleva no recibe un segundo logotipo.
  El encabezado se repite en todas las páginas y sale en el PDF.
- **Abrir del laboratorio:** cualquier documento de los resultados (`/api/outbox`); se abre en su propia ventana de la app (Vista ›
  Cambiar ventanas) y recibe el logotipo como cualquier otro.
- **Insertar cuenta** (solo en el panel): botón de la barra que lista las **cuentas activas** de la plataforma (no eliminadas ni
  bloqueadas; `GET /api/admin/accounts`, la misma lista que usa «Enviar», con la sesión del administrador). Se busca por correo o ID,
  se puede filtrar «Solo Pro» y se elige qué escribir:
  - **Correo:** el correo de la cuenta, justo donde está el cursor (o en lugar de lo seleccionado), en medio de una frase si hace falta;
  - **Ficha completa:** Cuenta, ID, Plan, Acceso y Alta, una por línea (si el cursor está en medio de un texto, empieza en una línea
    nueva).
  Se escribe con `text.insert` en el documento activo, también en un encabezado si el cursor está ahí. Después el cursor sigue en el
  documento para continuar escribiendo; Intro inserta la primera cuenta de la búsqueda y Escape cierra la lista sin cerrar WordCraft.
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

## Carga y gráficos

- **Descarga:** el motor pesa 61 MB (22 MB comprimidos). La ventana lo descarga con una barra de progreso real antes de abrir la app, y
  queda en la caché del navegador para siempre (`Cache-Control: immutable`: los archivos llevan su huella en el nombre). Al abrir el
  menú **Documentos** empieza a descargarse en segundo plano (salvo con «ahorro de datos»), así que al elegir WordCraft suele abrir al
  momento.
- **Gráficos:** se usa WebGL2 siempre que exista (estable en todos los equipos) y WebGPU si no; si el motor elegido falla o no responde en
  60 s, se prueba el otro solo. Si el navegador no tiene ninguno (aceleración por hardware apagada), no se descarga nada y la ventana
  explica cómo activarla en Chrome, Edge y Firefox, con un botón **Reintentar**.

## Probado en local

Por la cadena completa (Caddy, puerta del panel, OpencriptG en modo web, PHP y PostgreSQL):

- la hoja abre con el logotipo y se escribe con el teclado;
- **Archivo › Nuevo** y la plantilla «carta» de la app reciben el logotipo solos;
- si se quita el encabezado, el logotipo vuelve en segundos;
- un `.docx` sin encabezado y otro con un encabezado propio lo reciben (el texto propio queda debajo);
- «Enviar» crea el PDF y lo manda al buzón de una cuenta;
- descarga con progreso, y sin gráficos acelerados el aviso con «Reintentar»;
- «Insertar cuenta» escribe el correo en mitad de una frase (se sigue escribiendo después) y la ficha en líneas propias.
