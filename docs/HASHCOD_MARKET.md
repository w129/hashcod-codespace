# Mercado en Hashcod Codespace

La ventana **Mercado** reemplaza el panel Career4 (empleos) en las cuentas. En escritorio muestra el gráfico y el catálogo a dos columnas. En móvil ofrece un selector encima del gráfico y coloca el catálogo debajo. En **Admin → Mercado** se crean y editan instrumentos de forex, índices, acciones, cripto y materias primas. El administrador puede ocultarlos o mostrarlos e importar archivos JSON o CSV con fechas UTC y columnas `time,open,high,low,close,volume`; el volumen es opcional. Cada intervalo admite hasta 2,000 velas. Las correcciones sobrescriben la vela con la misma fecha.

Los ejemplos llevan **Datos de muestra** y una fecha de cierre fija. Los archivos cargados se muestran como **Histórico importado**. La serie muestra fecha UTC y tipo de fuente. Para mostrar datos de mercado de un proveedor, carga históricos que puedas redistribuir desde el Admin. La vista es de consulta y los datos importados se actualizan con nuevas cargas.

La API `/api/hashcod-market` exige sesión de cuenta en web. El puente local validado del escritorio puede leer el catálogo de muestra sin PostgreSQL. `/api/admin/market` reutiliza la autorización y el registro de eventos del Admin. Las mutaciones requieren prueba de la acción cuando el doble acceso está armado y usan el PostgreSQL compartido existente. La pantalla del Admin refleja el modo de consulta cuando el almacenamiento no está configurado.

## Recursos y alcance

| Recurso | Uso |
| --- | --- |
| [Calibrain Harness](https://github.com/zadescoxp/calibrain-harness) | Referencia MIT para el contrato OHLCV, el uso de velas cerradas y la actualización por fecha. El backend PHP implementa ese contrato con persistencia existente. |
| [TradingView Lightweight Charts](https://github.com/tradingview/lightweight-charts), [Apache ECharts](https://github.com/apache/echarts) y [KLineChart](https://github.com/klinecharts/KLineChart) | Dependencias npm fijadas para velas con volumen, línea con zoom y Heikin-Ashi, respectivamente. La vista principal muestra la atribución incorporada de TradingView. |
| [TA-Lib](https://github.com/TA-Lib/ta-lib) | Referencia matemática para SMA 20 y RSI 14. Los indicadores se calculan localmente sobre las velas visibles, con el calentamiento de Wilder y la convención para una serie plana. |
| [CCXT](https://github.com/ccxt/ccxt) | Exportador histórico opcional para pares de cripto spot desde los métodos de datos públicos. |
| [Pairlens](https://github.com/Pairlens/fast-financial-charts) y [OrderCraft](https://github.com/ordercraft-hq/terminal) | Referencias de interacción para selector, encuadre de precios, indicadores y capas del gráfico. |
| [LEAN](https://github.com/QuantConnect/Lean) y [TigerBeetle](https://github.com/tigerbeetle/tigerbeetle) | Evaluados para simulación de estrategias y contabilidad transaccional. El visor y catálogo no necesitan un servicio de backtesting ni de contabilidad. |

Para importar cripto desde CCXT, instala el paquete Python `ccxt` en un entorno local y ejecuta `python scripts/market-fetch-ohlcv.py kraken BTC/USD 1d > btc-usd-1d.json`. En Admin, crea `BTCUSD`, elige **Histórico importado**, selecciona **1 día** y carga el archivo. Para acciones, divisas e índices, importa un histórico autorizado en CSV o JSON.

Las lecturas y escrituras del Admin requieren el servidor web. En Windows se empaqueta el mismo frontend y la misma API, con velas de muestra si el almacenamiento compartido no está disponible.
