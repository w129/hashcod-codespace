# Saldo RaaS: aviso, descargas, bloqueo y retención

Lo que se publica en `/privacy#politica-raas` (`platform-policies.php`) y lo que aplica el código (`raas-debt-lib.php`).
`tests/test_platform_policies.php` falla si el texto y las constantes dejan de coincidir.

## Reglas

| Regla | Valor | Constante |
|---|---|---|
| Cuenta desde | 4 de diciembre de 2026, 00:00 UTC (lo anterior no se cobra) | `RAAS_DEBT_FROM` |
| Mes de uso | mes UTC; se cobra al cerrarse | — |
| Mínimo | menos de US$1.00 pasa al mes siguiente | `RAAS_DEBT_MIN` |
| Vence | día 15 del mes siguiente, 11:59:59 p. m. hora de RD (UTC−4) | `RAAS_DEBT_DUE_DAY`, `RAAS_DEBT_TZ_OFFSET` |
| Retención | 90 días desde el bloqueo | `RAAS_DEBT_RETENTION_DAYS` |
| Pago | WhatsApp +1 829 472 1257 con la referencia `HC-XXXXXXXX` (nunca el correo) | `RAAS_DEBT_WHATSAPP` |

Cargos: solo las entradas `raas` del diario (`platform-journal-lib.php`) cuya firma HMAC es válida; una fila alterada no se cobra.
Saldo = meses cerrados − pagos no anulados.

## Estados

- `clear` (al día): nada cambia.
- `due` (con deuda, sin vencer): la cuenta funciona, pero **no se descarga nada**. El servidor niega cada descarga con
  `403 debt_download_blocked` (`raasDebtNoDownload()` en cada punto de descarga: file vault, Files web y CLI, buzón, envíos,
  nube, constancias propias, paquetes HIN, exportación del chat de skills, consola Floci, zip de repos, formularios, Consigna).
  Ver sin descargar (vista previa en línea) sigue permitido. En la página, `raas-download-guard.js` frena además lo que las
  herramientas generan en el navegador (enlaces `download`/`blob:`/`data:`, `a.click()`, `showSaveFilePicker`, marcos del
  mismo origen). Es una barrera de interfaz: lo que se genera en el propio navegador no se puede impedir del todo.
- `blocked` (venció el día 15): `raasDebtRouterGate()` responde `403 account_blocked` a `/api/*`, workspace, file vault,
  sync, Jupyter, MCSI skill-creation y servicios en la nube; las páginas vuelven a `/` (303). Siguen abiertas: sesión, período,
  aceptación de políticas, el propio saldo, diario, visitas, horas pico, rutas de admin y verificación pública de constancias.
  La plataforma muestra una pantalla de bloqueo (`RaasDebtGate.jsx`) con el saldo, la referencia, «Pagar por WhatsApp», la
  política y «Cerrar sesión»; el resto de la página queda inerte.
- Retención: los archivos quedan **retenidos, no cedidos**: no se borran, no se usan y no son forma de pago. Pasados los 90
  días el admin *puede* eliminar la cuenta (a mano; no hay borrado automático). Los derechos sobre datos personales siguen.

Un error al leer el estado no bloquea a nadie (falla abierto). El estado se guarda en caché hasta 5 minutos, nunca más allá del
fin de mes ni del vencimiento; un pago la borra al momento.

## Admin

Negocio › Gasto RaaS: cada cuenta muestra su estado y su saldo; el filtro «Con deuda»; al abrir una cuenta se registra un
pago o ajuste (`POST /api/admin/raas-payment`, con prueba de acción por passkey y auditoría) y se anula uno en dos pasos.
Los pagos viven en shared-kv `raas-debt` / `pay:u:<uid>` (o `data_storage/raas-debt/` sin base de datos).

## API

`GET /api/raas-debt` (misma origen, 60/min): `{ok, account, state, balanceUsd, debtMonth, dueAt, blockedAt, retentionEndsAt,
ref, payUrl, policyUrl, …}`.

## Pruebas

- `php tests/test_raas_debt.php`: cálculo, estados, mínimo, HMAC, almacenamiento, rutas.
- `php tests/test_platform_policies.php`: texto publicado = código.
- `node tests/e2e/test_raas_debt_browser.js`: router real por HTTPS con el reloj fijado (`HASHCOD_RAAS_DEBT_CLOCK`), diario
  firmado, descargas negadas, cuenta bloqueada, aviso y pantalla en Chromium, pago que desbloquea, anulación que vuelve a
  bloquear, `/privacy`, 390 px. `RAAS_DEBT_SHOTS=<dir>` guarda capturas.
