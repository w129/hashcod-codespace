# Mercado en Hashcod Codespace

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

## Identidad visual del instrumento
El editor de Admin admite PNG, JPEG y WebP de hasta 5 MiB y convierte la imagen localmente en miniatura PNG de 96 × 96. El backend solo acepta dicha miniatura, no enlaces externos ni SVG. Se persiste en el catálogo con el instrumento. Los índices existentes sin imagen muestran una identidad automática según su símbolo. UI Arc Dialog/Button y Animate UI Checkbox se reutilizan desde sus componentes originales incluidos en el repositorio.
