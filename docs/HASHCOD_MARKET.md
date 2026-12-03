# Mercado en Hashcod Codespace

> **2026-12-03:** el Mercado ya no se muestra en la pantalla principal de las cuentas; en su sitio está «Tu hora en Hashcod» (docs/HABIT_PLANNER.md). El código del Mercado (`center-empty-state-build/market/`, la API y el Admin → Mercado) sigue en el repositorio y el Admin lo usa.

La ventana **Mercado** reemplaza el panel Career4 (empleos) en las cuentas. En escritorio muestra el gráfico y el catálogo a dos columnas. En móvil ofrece un selector encima del gráfico y coloca el catálogo debajo. En **Admin → Mercado** se crean y editan instrumentos de forex, índices, acciones, cripto y materias primas. El administrador puede ocultarlos o mostrarlos e importar archivos JSON o CSV con fechas UTC y columnas `time,open,high,low,close,volume`; el volumen es opcional. Cada intervalo admite hasta 2,000 velas. Las correcciones sobrescriben la vela con la misma fecha.

El catálogo comienza vacío. Los registros anteriores se conservan en su espacio de almacenamiento anterior. Cada instrumento requiere indicar el proveedor y cargar sus precios históricos de una fuente autorizada. La ventana indica proveedor, histórico importado y fecha de la última vela en UTC. Actualiza la serie con nuevas cargas.

Al crear un índice, sube un archivo `.py` (sin el antiguo límite de 4 KiB) con una función `keep(time, open, high, low, close, volume)`. Devuelve una condición booleana para seleccionar las velas del proveedor. El servidor interpreta un subconjunto de expresiones Python sin ejecutar código arbitrario. Una regla nunca genera, sustituye ni altera precios. Ejemplo que conserva todas las velas válidas:

```python
def keep(time, open, high, low, close, volume):
    return close > 0
```

El modo Python continuo arranca automáticamente el archivo subido mediante el supervisor interno del contenedor, con UID dedicado, entorno vacío, socket Unix privado, chroot sin credenciales y seccomp obligatorios. No se necesita URL ni token del runner; no existe fallback sin aislamiento. El contrato es `--mode live --interval 1 --tick-ms 100`, JSON por stdout, evento status:started y ticks JSON por stdin. La API POST /api/admin/market admite action=tick, symbol y tick={timestamp,price,volume,id}, con sesión y prueba de acción del administrador; el proveedor debe enviar operaciones reales del segundo actual. Las velas cerradas deben coincidir con los ticks recibidos y no se aceptan velas sintéticas ni sin operaciones. El gráfico consulta cada 2,5 segundos. El algoritmo se restaura desde el catálogo al consultar tras un reinicio. Los datos no tienen certificación independiente de procedencia. El límite JSON predeterminado es 16 MiB; la capacidad del host sigue siendo finita.

El importador también admite instantáneas JSON de `GET /indices/{symbol}` del servidor FastAPI adjunto. Selecciona el símbolo e intervalo correspondientes, incluido **1 segundo**. El importador acepta las velas cerradas en modo `live` y descarta las de relleno (`no_trade`). El origen de una instantánea debe verificarse antes de cargarla. La importación no arranca el runner ni abre su WebSocket.

La API `/api/hashcod-market` exige sesión de cuenta en web. El puente local validado del escritorio permite la lectura. `/api/admin/market` reutiliza la autorización y el registro de eventos del Admin. Las mutaciones requieren prueba de la acción cuando el doble acceso está armado y usan el PostgreSQL compartido existente. La pantalla del Admin refleja el modo de consulta cuando el almacenamiento no está configurado.

## Recursos y alcance

| Recurso | Uso |
| --- | --- |
| [Calibrain Harness](https://github.com/zadescoxp/calibrain-harness) | Referencia MIT para el contrato OHLCV, el uso de velas cerradas y la actualización por fecha. El backend PHP implementa ese contrato con persistencia existente. |
| [TradingView Lightweight Charts](https://github.com/tradingview/lightweight-charts) y [Apache ECharts](https://github.com/apache/echarts) | Dependencias npm fijadas para velas OHLC con volumen y línea con zoom. La vista muestra el icono oficial de Hashcod y conserva la atribución textual enlazada a TradingView. |
| [TA-Lib](https://github.com/TA-Lib/ta-lib) | Referencia matemática para SMA 20 y RSI 14. Los indicadores se calculan localmente sobre las velas visibles, con el calentamiento de Wilder y la convención para una serie plana. |
| [CCXT](https://github.com/ccxt/ccxt) | Exportador histórico opcional para pares de cripto spot desde los métodos de datos públicos. |
| [Pairlens](https://github.com/Pairlens/fast-financial-charts) y [OrderCraft](https://github.com/ordercraft-hq/terminal) | Referencias de interacción para selector, encuadre de precios, indicadores y capas del gráfico. |
| [LEAN](https://github.com/QuantConnect/Lean) y [TigerBeetle](https://github.com/tigerbeetle/tigerbeetle) | Evaluados para simulación de estrategias y contabilidad transaccional. El visor y catálogo no necesitan un servicio de backtesting ni de contabilidad. |

Para importar cripto desde CCXT, instala el paquete Python `ccxt` en un entorno local y ejecuta `python scripts/market-fetch-ohlcv.py kraken BTC/USD 1d > btc-usd-1d.json`. En Admin, crea `BTCUSD`, elige **Histórico importado**, selecciona **1 día** y carga el archivo. Para acciones, divisas e índices, importa un histórico autorizado en CSV o JSON.

Las lecturas y escrituras del Admin requieren el servidor web. En Windows se empaqueta el mismo frontend y la misma API. El catálogo aparece vacío si el almacenamiento compartido no está disponible.

## Índices autónomos de demostración
En Admin → Mercado, selecciona Python continuo y Origen de precios: Autónomo. El archivo se ejecuta con `--mode demo --interval 1 --tick-ms 100` y debe emitir eventos JSON compatibles, con `synthetic: true`. No requiere ticks de proveedor. Los datos sintéticos quedan en una serie separada y etiquetada, no admiten importación histórica real ni operaciones de dinero real. Los índices existentes conservan su modo live hasta que un administrador cambie expresamente el origen. El gráfico consulta cada segundo mientras está abierto. Los procesos siguen sujetos a límites de recursos y pueden requerir reinicio.

En esta versión el modo sintético admite exclusivamente velas cerradas de 1 segundo; no se muestran intervalos superiores parciales como velas completas.

## Cómo crear un índice paso a paso
1. **Admin → Mercado → Nuevo instrumento**, tipo **Índices**.
2. En **Empieza con una plantilla** elige una (cada una deja el motor y el archivo listos; con el botón de descarga obtienes el `.py` para adaptarlo):

| Plantilla | Motor | Qué hace |
| --- | --- | --- |
| Índice sintético | Python continuo · autónomo | Paseo aleatorio con reversión a la media, base 1000. Para probar el mercado. |
| Cesta ponderada | Python continuo · autónomo | Cuatro componentes con ponderaciones (edita `COMPONENTS`), base 1000. |
| Cotizaciones reales | Python continuo · cotizaciones reales | Velas de 1 segundo con las operaciones que envía el proveedor (`action=tick`). |
| Filtro de velas | Filtro `keep` | Muestra solo velas importadas con operaciones y rango coherente. |

3. Indica símbolo y nombre, decide si se publica y pulsa **Guardar instrumento**.
4. La tarjeta **Vista previa** muestra el gráfico tal como lo verán las cuentas, con el estado del algoritmo y los intervalos disponibles. Publica cuando el resultado te convenza.

Las plantillas están en `center-empty-state-build/admin/market-templates.mjs` y se prueban con `node tests/test_market_templates.mjs`; se verificaron contra el ejecutor aislado real (chroot, UID propio y seccomp).

**Proveedor conectado: Coinbase Exchange.** `scripts/market-provider.php` (arrancado por `docker-entrypoint.sh`, registro en `/tmp/l8-market-provider.log`) escucha por WebSocket el canal público `matches` de Coinbase Exchange (sin clave ni cuenta) y entrega cada operación real al índice cuyo `feed` es `{source: "coinbase", product: "BTC-USD"}`. En Admin se elige en **Conexión con el proveedor** y **Par de Coinbase**. Un instrumento nuevo ya viene así, con la plantilla de cotizaciones reales cargada: basta con símbolo, nombre y guardar. Si el catálogo no tiene ningún índice conectado, el conector crea **BTCUSD** (Coinbase, BTC-USD), publicado (`HASHCOD_MARKET_SEED=0` lo evita; `HASHCOD_MARKET_PROVIDER=0` desactiva el conector). Las operaciones que llegan después de cerrarse su segundo se descartan, porque cada vela debe coincidir con las operaciones recibidas (en las pruebas, alrededor del 4 %). Cada 15 s el conector consulta todos los índices Python: siguen arrancados tras un despliegue y sus velas de 1 s se guardan aunque nadie tenga el gráfico abierto. «Mi proveedor por la API» mantiene el envío de ticks con `action=tick`.

**Continuidad tras un reinicio.** Al arrancar un algoritmo, el ejecutor le pasa el último cierre guardado en la variable `MARKET_LAST_CLOSE` (vacía la primera vez). Las plantillas sintéticas continúan desde ahí, sin salto en el gráfico; un algoritmo propio puede leerla igual.

**Índices de activos digitales.** Muestran datos cuando los titulares autorizan sus activos en Mercado › Mis activos y llega una observación de liquidación verificada (ver más abajo). No se inventan autorizaciones ni precios; mientras no las haya, el selector lo explica.

**Recuperación automática.** Si un algoritmo se detiene (error, límite de 120 s de CPU, reinicio del contenedor), el ejecutor lo vuelve a arrancar solo al consultarlo: a los 10 s, luego 20, 40… hasta 5 minutos entre intentos; una ejecución que duró 10 minutos vuelve a contar desde cero. Mientras tanto el Admin muestra «Detenido · se reintenta solo».

## Identidad visual del instrumento
El editor de Admin admite PNG, JPEG y WebP de hasta 5 MiB y convierte la imagen localmente en miniatura PNG de 96 × 96. El backend solo acepta dicha miniatura, no enlaces externos ni SVG. Se persiste en el catálogo con el instrumento. Los índices existentes sin imagen muestran una identidad automática según su símbolo. UI Arc Dialog/Button y Animate UI Checkbox se reutilizan desde sus componentes originales incluidos en el repositorio.

## Market de activos digitales
Nuevo modo `assets`, sin código Python. En `Mis activos` el titular autenticado autoriza un nombre público tras una solicitud de tokenización completada con constancia vigente. La asociación cuenta/solicitud se registra después de verificar el xu.dni y el código de Files en tokenization.submit; las solicitudes anteriores requieren volver a presentarse por el flujo existente para registrar la asociación (no se infiere propiedad legal). Admin selecciona 1–25 activos y ponderaciones de 10000 puntos básicos; el índice base 1000 usa precios relativos ponderados. La composición queda fija por símbolo. La revocación suspende el índice. No se publica código ni datos de contacto. El precio declarado al subir Files no se utiliza. `scripts/market-asset-observation.php` es una entrada CLI para un adaptador independiente que haya verificado una liquidación: JSON asset, reference, source, unitUsdCents, timestamp, firma HMAC-SHA256 como primer argumento con HASHCOD_MARKET_SETTLEMENT_HMAC. No es un sistema de pagos ni de negociación. Sin adaptador conectado no hay cotizaciones. El historial se reconstruye desde el diario persistente, hasta 100000 eventos (sin eliminación automática). No se crean velas ficticias en ausencia de eventos. No hay ejecución de dinero real.

La autorización es una declaración expresa de derechos del solicitante autenticado, no un dictamen de titularidad. La identificación de la cuenta se registra al presentar la solicitud con las credenciales existentes. El diario rechaza eventos anteriores al último registrado para evitar la modificación retrospectiva de velas; la certificación se comprueba en cada consulta. El importe declarado en Files no equivale a un valor de mercado.

## Índices de tokenización (automáticos)
Cada vez que una cuenta envía un activo a tokenizar, la plataforma crea su índice en el Mercado (`hashcod-market-tokenization.php`): símbolo **TK** + 6 caracteres de la solicitud, nombre «Tokenización · archivo». Su valor sigue el avance real de la solicitud con una fórmula fija, sin precios inventados ni ruido:

| Etapa de la solicitud | Nivel |
| --- | --- |
| Enviada | 100 |
| En proceso | 130, +1,5 por día (máximo 155) |
| Esperando pago | 165, +1 por día (máximo 190) |
| Completada | 200 |
| Constancia PSOT vinculada | +10 |
| Retrasada | −15 desde el nivel en que estaba y −1 por día (mínimo 85) |

Las velas (1 h, 4 h, 1 día, 1 semana) se calculan de esos eventos; el volumen es el número de eventos de la tokenización. Los eventos llegan solos: el envío de la cuenta (`submit`), cada cambio de estado del administrador (`update`), la constancia vinculada (`link`) y la lista de solicitudes del Admin, que sincroniza todas, también las anteriores a esta función (para esas, el estado actual se fecha al sincronizar porque la lista no trae la fecha de cada cambio).

**Privacidad.** Una solicitud de tokenización es privada: su índice lo ven su titular (en su Mercado, con la línea de etapas) y el administrador. «Publicar instrumento» en Admin › Mercado lo muestra a todas las cuentas; también se pueden cambiar su nombre y logotipo. El titular nunca aparece en los datos del índice. Es un índice de progreso, no un precio negociable. Prueba: `php tests/test_market_tokenization.php` (la parte de base de datos necesita `HASHCOD_STATE_DATABASE_URL`).
