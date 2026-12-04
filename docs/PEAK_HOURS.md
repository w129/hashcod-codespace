# Horas pico

La tarjeta **«Horas pico»** de la pantalla principal (en el sitio que tenía el MCSI skill-creation) y el freno real de las herramientas a
esas horas. Pedido del dueño, 2026-12-03. Las horas son de la plataforma: **República Dominicana** (`America/Santo_Domingo`, UTC−4 todo el
año; `HASHCOD_PEAK_TZ` la cambia). El servidor no usa la zona ni el reloj del navegador, así que cambiar el reloj del equipo no salta nada.

| Fila | Qué es | Cuándo | Qué pasa |
|---|---|---|---|
| **ERDT** | Ecosystem of rapid-deployment tools | 12:00 | 30 min de **plataforma lenta**: cada herramienta tarda 2,5 s en abrir (con aviso) y cada llamada a una ruta de herramienta espera 0,9 s en el servidor |
| **TBU** | Tool-based usage | 00:00, 16:00, 18:00, 20:00 | 30 min de **herramientas en pausa**: no abren ni se cobran, y el servidor responde `403 peak_pause` con `Retry-After` |
| **HUM** | Hours when you use it most | según la persona | rojo en sus horas de más uso, amarillo en las de menos (informativo) |
| **Database** | Lo que guardas en las herramientas | según la persona | rojo en las horas en que guarda mucho, amarillo en las de poco (informativo) |

**Colores.** Cada fila son las 48 medias horas de hoy. En ERDT y TBU: **rojo** la media hora del evento, **amarillo** la hora anterior,
verde el resto. HUM y Database salen de la bitácora real de la persona (`platform-journal-lib.php`, últimos 30 días, por hora): HUM cuenta
todo (entradas, herramientas abiertas, archivos subidos) y Database los archivos guardados en Files. Rojo cuando la hora tiene al menos el
60 % de la hora más alta (y al menos 2 registros en HUM, 3 en Database: un solo guardado no es «demasiado»), amarillo si tiene algo, gris
sin nada. HUM y Database no frenan nada; si se quiere que frenen, es un cambio pequeño en `peakState()`.

**Cabecera.** «Todo disponible», «Pausa a las 16:00 · 50 min» (la hora antes), «Herramientas en pausa · vuelven 16:30» o «Plataforma
lenta · hasta 12:30». Una marca bajo la barra señala la media hora de ahora.

## Qué se frena

- **En el navegador** (`first-screen-branched-menu-build/lib/peak-gate.js`): un clic en una herramienta —la barra (`data-raas`), la
  Toolbook, Jupyter MFA, PdfCraft y Hashcod Craft— en la fase de captura de `window`, antes que React y que el cobro RaaS.
- **En el servidor** (`platform-peak-lib.php`, `peakGuard()`): todas las rutas que piden herramientas (`platformPeriodGuard(true)`,
  también el guardia general de `/api/*` en `router.php`), el cobro RaaS, la entrada de Jupyter MFA y `/skills-editor`.
- **No se frena**: el guardado automático del trabajo (`hashcod-workspace-*`, `hashcod-sync.php`), para no perder lo ya escrito. Una
  herramienta que ya estaba abierta sigue en pantalla, pero sus llamadas al servidor reciben `peak_pause` durante la pausa.

## Interfaz

`PeakHoursCard.jsx` + `peak-hours.css`, adaptados de **Uptime Card** de Kokonut UI (@dorianbaffier, kokonutui.com, MIT): la lupa que
ensancha las barras bajo el puntero, el deslizador con teclado (flechas, Inicio/Fin, Enter fija, Esc suelta) y el detalle de la media hora
fijada. Sin Tailwind ni lucide: tokens de la pantalla principal, textos en español, `prefers-reduced-motion` respetado.

## API

`GET /api/platform-peak` (solo lectura, mismo dueño que la bitácora): `services` (las cuatro filas con `slots`), `state`, `windows`
(las ventanas que vienen, para que el navegador frene en el segundo justo), `now`, `dayStart`, `timeZone`, `enforced`.

## Variables

- `HASHCOD_PEAK_TZ`: la zona de la plataforma (por defecto `America/Santo_Domingo`).
- `HASHCOD_PEAK_OFF=1`: apaga el freno (emergencias); la tarjeta sigue mostrando las horas.
- `HASHCOD_PEAK_CLOCK=<unix>`: **solo pruebas**, fija el reloj de la plataforma.

Las horas se cambian en `PEAK_EVENTS` (`platform-peak-lib.php`).

## Pruebas

- `php tests/test_platform_peak.php`: horario, barras, estado, niveles de HUM/Database con la bitácora real y el guardia en un proceso real.
- `node tests/e2e/test_peak_hours_browser.js`: la tarjeta, la pausa (sin abrir ni cobrar, 403 en el servidor, Jupyter y el Editor de
  skills), ERDT lenta, el aviso, HUM/Database y móvil, en Chromium contra `router.php` por HTTPS.

Las demás pruebas de navegador usan el reloj real: si se corren justo en una pausa TBU, ponles `HASHCOD_PEAK_OFF=1`.
