# Buzón de etiquetas

El administrador crea una etiqueta en **OpencriptG → Etiquetas → Crear etiqueta de envío** (en el panel, `/admin/opencriptg/`), pulsa
**«Asignar a cuenta»**, elige la cuenta y la envía. La etiqueta llega **solo** al buzón de esa cuenta. La cuenta la ve en el botón del
buzón, el primero de la fila de herramientas de la plataforma (a la izquierda de Jupyter, Manual, Formularios, Constancias…), con un punto
rojo mientras tenga etiquetas sin leer.

## Piezas

| Pieza | Archivo | Qué hace |
|---|---|---|
| Asignar | `opencriptg-web/src/labels.ts` (`openAssign`, `sendAssign`, `assignPanel`) | Solo en modo web. Lista las cuentas con `GET /api/admin/accounts` (las bloqueadas no salen), y envía la referencia, el SVG de la vista previa, el título y la nota a `POST /api/admin/label-inbox-send`. |
| Envío | `router.php` (`/api/admin/label-inbox-send`) | Pasa por `adminRequire()` (como todo `/api/admin/*`), exige petición del mismo origen (`Origin` + `X-Requested-With`) y comprueba en Supabase Auth que la cuenta existe **y** que su correo coincide (`adminAccountsLoad`). Queda en la auditoría encadenada (`label-inbox-send`). |
| Almacén | `label-inbox-lib.php` | Un buzón por id de cuenta (el mismo que da `hashcodAuthSession()`), cifrado con `secretsEncrypt` (AES-256-GCM, clave de datos de la plataforma). Va al almacén PostgreSQL compartido (`hc_kv`, espacio `label_inbox`) si está activo, como en producción; si no, a `data_storage/label_inbox/`. Cambios atómicos (`FOR UPDATE` / `flock`). Máximo 100 etiquetas por cuenta (la más vieja sale) y 1,5 MB por SVG. |
| Buzón | `label-inbox-api.php` (`/api/label-inbox`) | Solo con sesión de cuenta. `GET` lista sin imágenes; `GET ?svg=<id>` da la imagen (`&dl=1` para descargarla); `POST {action: read \| read-all \| delete}`, del mismo origen y con límite de frecuencia. Una cuenta nunca puede leer, pedir la imagen ni borrar el buzón de otra: todo va por el uid de la sesión. |
| Interfaz | `center-empty-state-build/LabelInboxTool.jsx`, `LabelInboxIcon.jsx`, `label-inbox-tool.css`; botón en `entry.jsx` | Lista con miniaturas, vista grande, «Descargar SVG», «Eliminar» (con confirmación) y «Marcar todo leído». Estados de carga, vacío, error y sin sesión; modo oscuro, móvil y movimiento reducido. |

## Seguridad de la imagen

El SVG lo genera OpencriptG, pero se trata como no fiable igualmente. Se guarda solo si empieza por `<svg`, y la cuenta nunca lo recibe
como HTML: se muestra con `<img>`, donde un SVG no ejecuta scripts. Además, el servidor lo sirve con
`Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; sandbox` y `nosniff`, así que
tampoco ejecuta nada si se abre directamente.

## Probar

```bash
php tests/security/test-label-inbox.php
```

```bash
CONSTANCIA_TEST_PG=postgres://usuario@127.0.0.1:5432/bd_desechable php tests/security/test-label-inbox.php
```

La primera prueba usa archivos locales. La segunda usa además PostgreSQL: 34 comprobaciones de aislamiento entre cuentas, cifrado en
reposo, orden, leer, borrar, tope de etiquetas y uid no válido.
