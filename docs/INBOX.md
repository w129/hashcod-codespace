# Buzón

Desde **cualquier herramienta de OpencriptG** (en el panel, `/admin/opencriptg/`), el administrador pulsa **«Enviar»** en la cabecera.
Elige qué enviar y a qué cuenta, y puede añadir un mensaje. El archivo llega **solo** al buzón de esa cuenta: el botón del buzón es el
primero de la fila de herramientas de la plataforma y lleva un punto rojo mientras haya envíos sin leer.

## Qué se puede enviar

- **El resultado actual** de la herramienta, si lo ofrece sin necesidad de guardarlo (`outboxCurrent()`):
  - **Etiquetas:** la etiqueta que se ve en pantalla.
  - **Constancia PSOT:** con la constancia ya emitida, su PDF (`/api/constancia/file/HC-….pdf`, el mismo de «Ver el certificado»), con
    nombre `HC-….pdf` y título `Constancia HC-…`. La cuenta a la que se asignó la constancia aparece ya elegida; se puede cambiar.
    Antes de emitir no hay resultado actual. Prueba: `tests/e2e/test_ocg_psot_send_browser.js` (emite una constancia real y comprueba
    que llega al buzón idéntica, byte a byte).
- **Su último resultado guardado.** `revealSavedFile` y `exportFlow` anotan cada archivo guardado o exportado. Al abrir «Enviar», ese
  resultado aparece ya elegido si es de esa herramienta y de la última media hora.
- **Cualquier resultado del laboratorio**, con buscador y filtro por herramienta: obras de CipherLine, etiquetas, Markdown, hojas,
  reuniones, conversiones, informes de EOC/DVC/CEV/IAD/VB/Pull inyec, lotes, archivos de la bóveda, códigos de la consola (`codes/*.coffee`)
  y lo exportado en modo web (`@descargas/`).
- **Nunca** se puede enviar `.ocg-keys`, `codes/keys`, archivos ocultos, enlaces simbólicos ni nada fuera del espacio de trabajo
  (`outboxResolve`, con pruebas en `outbox_test.go`).

## Sin tamaño máximo

No hay tope por archivo ni por cuenta, y nada se borra solo: un envío desaparece únicamente cuando la cuenta lo elimina.

- **El envío va por trozos de 4 MB.** El navegador del administrador lee el resultado a OpencriptG por trozos (`/api/outbox` `read` con
  `offset`) y lo sube igual: `begin`, `chunk` (en orden) y `finish`. La barra de progreso muestra lo enviado y cada trozo se reintenta si
  la red falla.
- **Cada trozo se guarda cifrado aparte en Supabase Storage** (ver más abajo). Nada se carga entero en memoria ni viaja de una vez.
- **Las subidas a medias no dejan restos:** sus trozos caducan en un día, y al terminar se fijan.
- **La descarga sale en flujo, trozo a trozo,** y Caddy deja hasta 1 hora por respuesta (`write 3600s`). La vista previa de texto
  muestra los primeros 512 KB.
- Probado en local con 40 MB por la cadena completa: subida en 3,4 s, descarga idéntica y sin errores de memoria (PHP a 128 MB).

## Los archivos van a Supabase Storage

Para no ocupar el disco de la base de datos de Railway, el archivo de cada envío va a **Supabase Storage**, en un bucket privado
`hashcod-inbox` (se cambia con `INBOX_SUPABASE_BUCKET`).

- **Qué se guarda dónde:** en Supabase solo hay trozos cifrados (`<uid>/<id>/<n>.bin`, cada uno con AES-256-GCM y la clave de datos de
  la plataforma). En la base de datos queda únicamente la lista de cada buzón, que ocupa unos cientos de bytes por envío.
- **Credenciales:** `SUPABASE_URL` con su clave de servicio o, si no está definida (como hoy en producción), el proyecto de las cuentas:
  `HASHCOD_AUTH_SUPABASE_URL` con su clave de servicio, la misma con la que el panel lista las cuentas. La clave nunca sale del servidor.
- **Subidas abandonadas:** quedan apuntadas en `inbox_pend` y, pasado un día, sus trozos se borran de Supabase.
- **Envíos anteriores:** cada envío recuerda dónde está su archivo (`store`), así que los ya guardados en la base de datos se siguen
  leyendo.
- **Si Supabase Storage no responde al empezar un envío,** el archivo va a la base de datos en lugar de fallar.
- **Para forzar la base de datos:** `INBOX_STORAGE=db`.
- **Probado** con un Storage simulado (`tests/fixtures/supabase-storage-fake.js`) y de punta a punta con 40 MB: en Supabase quedaron
  10 objetos cifrados y en la base de datos 0 bytes de ese archivo.

Lo que sí hay que vigilar:

- **El plan de Supabase:** el gratuito incluye 1 GB de Storage; por encima hace falta el plan Pro. Los trozos de 4 MB están muy por
  debajo del límite por archivo de cualquier plan.
- **Los procesos de PHP:** son pocos (unos 4) y una descarga muy grande ocupa uno mientras dura.

## Piezas

| Pieza | Archivo | Qué hace |
|---|---|---|
| Botón y diálogo | `opencriptg-web/src/outbox.ts` (`outboxBtn`, `OutboxDialog`) | Está en las 9 cabeceras: la común (`ToolDialog.shell`) y las propias de EOC, DVC, CEV, IAD, CipherLine, Pull inyec, VB y Archivo. Solo aparece en modo web. Lista las cuentas con `GET /api/admin/accounts` (las bloqueadas no salen) y envía a `POST /api/admin/inbox-send`. |
| Resultados | `opencriptg-web/cmd/desktop/outbox.go` (`/api/outbox`) | `list`: resultados recientes de todas las herramientas, con la herramienta que los creó. `read`: un resultado en base64. Protegido por el token de sesión y el bloqueo de OpencriptG. |
| Envío | `router.php` (`/api/admin/inbox-send`) | `begin`, `chunk` y `finish`. Pasa por `adminRequire()` y exige el mismo origen (`Origin` + `X-Requested-With`). Al comenzar, comprueba en Supabase Auth que la cuenta existe **y** que el correo coincide. Al terminar, queda en la auditoría encadenada (`inbox-send`, con la herramienta, el nombre y el tamaño). |
| Almacén | `inbox-lib.php` | Por cuenta: un índice (la lista, en el almacén PostgreSQL compartido `hc_kv`, espacio `inbox`, o en `data_storage/inbox/`) y los trozos de cada archivo en Supabase Storage (o, sin credenciales, junto al índice). Todo cifrado con `secretsEncrypt` (AES-256-GCM). Subidas en curso en `inbox_up`. El tipo lo decide el servidor por la extensión, nunca el cliente. Sin topes. Los envíos del buzón de etiquetas anterior (`label_inbox`) y del primer formato (un solo valor por archivo) se siguen leyendo; los primeros se migran solos. |
| Buzón de la cuenta | `inbox-api.php` (`/api/inbox`) | Solo con sesión de cuenta. `GET` lista; `?file=<id>` descarga en flujo; `&view=1` da la vista previa (solo imágenes y texto); `POST {action: read \| read-all \| delete}`. |
| Interfaz | `center-empty-state-build/InboxTool.jsx`, `inbox-tool.css`, `arc/` | Hecha con componentes de **UI Arc** (https://uiarc.dev, MIT, © 2026 Elia Kuratli): Dialog, Tabs, Badge, Button, EmptyState y Tooltip, copiados en `arc/` con sus CSS modules. Tokens claros de `foundation.css`, limitados a `[data-arc]` para no tocar los estilos de la plataforma. Pestañas Todo / Sin leer / Etiquetas / Archivos; insignia de color por herramienta; vista previa de imágenes y texto; descarga, borrado con confirmación y «marcar todo leído». |

## Seguridad de lo que se muestra

El servidor sirve todo aislado: `Content-Security-Policy: default-src 'none'; …; sandbox`, `nosniff`, sin poder enmarcarse.

- **Imágenes:** la página las muestra con `<img>`, donde un SVG no ejecuta scripts.
- **Texto:** va siempre como `text/plain`. Un `.html` o un `.svg` nunca se interpreta como página.
- **Resto de archivos:** se descargan como `application/octet-stream`.

## Probar

```bash
php tests/security/test-inbox.php
```

```bash
CONSTANCIA_TEST_PG=postgres://usuario@127.0.0.1:5432/bd_desechable php tests/security/test-inbox.php
```

```bash
cd opencriptg-web && go test ./cmd/desktop -run TestOutbox
```

La segunda prueba hace 62 comprobaciones:
- aislamiento entre cuentas y cifrado de la lista y de los trozos;
- tipos de archivo, archivo de varios trozos, descarga en flujo y corte de la vista previa;
- reglas de la subida (orden, tamaño anunciado, partes que faltan) y caducidad de las subidas abandonadas;
- 105 envíos sin que se borre ninguno, borrado con todos sus trozos, formatos anteriores y migración.
