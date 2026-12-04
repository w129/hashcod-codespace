# Acceso USSD

La cuenta vincula su teléfono y un PIN de 4 dígitos en la tarjeta «Acceso USSD», debajo de «Tu límite». Después, al marcar el
código USSD desde ese teléfono, consulta su límite de gasto y lo que gastó en RaaS este mes. No hace falta internet. No hay
simulador: lo único que contesta es el webhook real.

## Cómo llega una llamada

```
teléfono ──*1290#──▶ operadora / agregador (p. ej. Africa's Talking) ──POST──▶ https://hashcodcodespace.dev/ussd
                                                                        ◀── text/plain «CON …» / «END …»
```

Marcar `*1290#` solo funciona cuando la operadora o el agregador asigna ese código y apunta su callback a
`https://hashcodcodespace.dev/ussd`. Hasta entonces, el webhook se prueba con `curl`. La tarjeta muestra `USSD_SHORTCODE` y no
inventa ningún código.

## Archivos

| Archivo | Qué hace |
|---|---|
| `platform-ussd-lib.php` | Vincular y desvincular, PIN (HMAC + Argon2id), número único, flujo CON/END, gasto y límite reales, webhook |
| `platform-ussd-api.php` | `GET /api/ussd/config`, `POST`/`DELETE /api/ussd/vincular` (solo con sesión y del mismo origen) |
| `router.php` | `/ussd` va antes del candado VPN, porque los agregadores llaman desde centros de datos; también monta `/api/ussd/*` |
| `first-screen-branched-menu-build/UssdAccess.jsx`, `ussd-access.css` | La tarjeta |
| `tests/test_platform_ussd.php`, `tests/e2e/test_ussd_access_browser.js` | Pruebas reales: librería, y router + Chromium + webhook |

## Datos

Se guardan en el espacio `ussd` de shared-kv: PostgreSQL `hc_kv` en producción, o
`data_storage/platform-ussd/ussd.json` (con flock) cuando no hay base de datos.

| Clave | Contenido |
|---|---|
| `u:<uid>` | `phone` (E.164), `pin` (hash), `enabled`, `fails`, `at` (actualizado), `usedAt` |
| `phone:<E.164>` | `uid`: índice único creado con `sharedKvInsertOnce`, de modo que un número pertenece a una sola cuenta |

Equivalencias con lo pedido:

- `ussd_phone` → `phone`
- `ussd_pin_hash` → `pin`
- `ussd_enabled` → `enabled`
- `ussd_failed_attempts` → `fails`
- `ussd_updated_at` → `at`

**PIN.** El PIN nunca se guarda en claro: se guarda
`password_hash(HMAC-SHA256(pin, HKDF(secreto del servidor)), Argon2id)`. Se rechazan los PIN fáciles de adivinar (`0000`…`9999`,
`1234`, `4321`, `0123`, `9876`).

**Gasto y límite.**

- **Gasto:** la suma de los cobros `raas` firmados de la bitácora de la cuenta en el mes actual (UTC).
- **Límite:** el de «Tu límite» (`raasBudgetGet`).

## El flujo

El campo `text` es acumulativo: `""`, después `"PIN"`, después `"PIN*opción"`. El PIN se comprueba en cada paso, así que mandar
directamente `"PIN*3"` no se salta la verificación.

| text | Respuesta |
|---|---|
| (número no vinculado) | `END Numero no vinculado a ninguna cuenta.` |
| (5 fallos) | `END Acceso bloqueado por intentos fallidos. Restablece tu PIN en la plataforma.` |
| `""` | `CON Hashcod\nIngresa tu PIN de 4 digitos:` |
| PIN malo | `END PIN incorrecto.` (suma un fallo) |
| PIN bueno | `CON Gasto RaaS del mes:\n1. Ver limite y disponible\n2. Ver gasto actual\n3. Resumen completo` (los fallos vuelven a 0) |
| `PIN*1` | `END Limite: US$X.XX\nDisponible: US$Y.YY` |
| `PIN*2` | `END Gasto RaaS del mes: US$Z.ZZ` |
| `PIN*3` | `END Gasto: US$Z.ZZ de US$X.XX\nQuedan: US$Y.YY` |
| otra cosa | `END Opcion no valida.` |

Si la cuenta no tiene límite, las opciones 1 y 3 lo dicen en lugar de inventar uno: `Sin limite de gasto`.

Las respuestas normales son HTTP 200 con `text/plain`. Algunas salidas usan otro código:

| HTTP | Respuesta | Cuándo |
|---|---|---|
| 401 | `END No autorizado.` | Falta el secreto o es incorrecto |
| 405 | — | El método no es POST |
| 429 | — | Más de 600 llamadas por minuto desde una IP |

Sobrepasar 30 llamadas en 10 minutos desde un mismo número devuelve 200 con `END Demasiados intentos. Intenta mas tarde.`

## Variables (Railway)

- `USSD_SHORTCODE`: por ejemplo `*1290#`. Solo se muestra en la tarjeta.
- `USSD_WEBHOOK_SECRET`: se recomienda ponerlo. Cuando existe, `/ussd` lo exige en uno de estos sitios:
  - la cabecera `X-USSD-Secret`
  - la cabecera `Authorization: Bearer …`
  - el parámetro `?token=…`, para agregadores que solo permiten una URL

  Sin él, cualquiera puede llamar a `/ussd`. El PIN y el bloqueo a los 5 fallos siguen protegiendo la cuenta, pero un atacante que
  conozca el número podría bloquearlo; el dueño lo desbloquea poniendo un PIN nuevo.

## Probar en producción con curl

Primero vincula tu teléfono en la tarjeta. Usa tu número E.164 y tu PIN; si no pusiste `USSD_WEBHOOK_SECRET`, quita la línea
`-H 'X-USSD-Secret: …'`.

```bash
curl -sS -X POST https://hashcodcodespace.dev/ussd -H 'X-USSD-Secret: TU_SECRETO' --data-urlencode 'sessionId=prueba-1' --data-urlencode 'phoneNumber=+18095551234' --data-urlencode 'text='
```

```bash
curl -sS -X POST https://hashcodcodespace.dev/ussd -H 'X-USSD-Secret: TU_SECRETO' --data-urlencode 'sessionId=prueba-1' --data-urlencode 'phoneNumber=+18095551234' --data-urlencode 'text=4826'
```

```bash
curl -sS -X POST https://hashcodcodespace.dev/ussd -H 'X-USSD-Secret: TU_SECRETO' --data-urlencode 'sessionId=prueba-1' --data-urlencode 'phoneNumber=+18095551234' --data-urlencode 'text=4826*3'
```

```bash
curl -sS -X POST https://hashcodcodespace.dev/ussd -H 'X-USSD-Secret: TU_SECRETO' -H 'Content-Type: application/json' -d '{"sessionId":"prueba-2","phoneNumber":"+18095551234","text":"4826*1"}'
```
