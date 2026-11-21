# Buzón

Desde **cualquier herramienta de OpencriptG** (en el panel, `/admin/opencriptg/`), el administrador pulsa **«Enviar»** en la cabecera.
Elige qué enviar y a qué cuenta, y puede añadir un mensaje. El archivo llega **solo** al buzón de esa cuenta: el botón del buzón es el
primero de la fila de herramientas de la plataforma y lleva un punto rojo mientras haya envíos sin leer.

## Qué se puede enviar

- **El resultado actual** de la herramienta, si lo ofrece sin necesidad de guardarlo. Hoy lo ofrece Etiquetas (`outboxCurrent()`): la
  etiqueta que se ve en pantalla.
- **Su último resultado guardado.** `revealSavedFile` y `exportFlow` anotan cada archivo guardado o exportado. Al abrir «Enviar», ese
  resultado aparece ya elegido si es de esa herramienta y de la última media hora.
- **Cualquier resultado del laboratorio**, con buscador y filtro por herramienta: obras de CipherLine, etiquetas, Markdown, hojas,
  reuniones, conversiones, informes de EOC/DVC/CEV/IAD/VB/Pull inyec, lotes, archivos de la bóveda, códigos de la consola (`codes/*.coffee`)
  y lo exportado en modo web (`@descargas/`).
- **Nunca** se puede enviar `.ocg-keys`, `codes/keys`, archivos ocultos, enlaces simbólicos ni nada fuera del espacio de trabajo
  (`outboxResolve`, con pruebas en `outbox_test.go`). Tope: 6 MB por archivo.

## Piezas

| Pieza | Archivo | Qué hace |
|---|---|---|
| Botón y diálogo | `opencriptg-web/src/outbox.ts` (`outboxBtn`, `OutboxDialog`) | Está en las 9 cabeceras: la común (`ToolDialog.shell`) y las propias de EOC, DVC, CEV, IAD, CipherLine, Pull inyec, VB y Archivo. Solo aparece en modo web. Lista las cuentas con `GET /api/admin/accounts` (las bloqueadas no salen) y envía a `POST /api/admin/inbox-send`. |
| Resultados | `opencriptg-web/cmd/desktop/outbox.go` (`/api/outbox`) | `list`: resultados recientes de todas las herramientas, con la herramienta que los creó. `read`: un resultado en base64. Protegido por el token de sesión y el bloqueo de OpencriptG. |
| Envío | `router.php` (`/api/admin/inbox-send`) | Pasa por `adminRequire()`, exige el mismo origen (`Origin` + `X-Requested-With`) y comprueba en Supabase Auth que la cuenta existe **y** que el correo coincide. Queda en la auditoría encadenada (`inbox-send`, con la herramienta, el nombre y el tamaño). |
| Almacén | `inbox-lib.php` | Por cuenta: un índice (la lista) y un valor por envío (el archivo), cifrados con `secretsEncrypt` (AES-256-GCM). Se guarda en el almacén PostgreSQL compartido (`hc_kv`, espacio `inbox`) o, sin él, en `data_storage/inbox/`. El tipo lo decide el servidor por la extensión, nunca el cliente. Topes por cuenta: 100 envíos y 100 MB; salen los más antiguos junto con su archivo. Los envíos del buzón de etiquetas anterior (`label_inbox`) se migran solos al leerlos. |
| Buzón de la cuenta | `inbox-api.php` (`/api/inbox`) | Solo con sesión de cuenta. `GET` lista; `?file=<id>` descarga; `&view=1` da la vista previa (solo imágenes y texto); `POST {action: read \| read-all \| delete}`. |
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

La segunda prueba hace 52 comprobaciones: aislamiento entre cuentas, cifrado de la lista y del contenido, tipos de archivo, topes,
borrado con su archivo y migración del buzón anterior.
