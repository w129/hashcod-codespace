# Risk Control Cash en NinjaTrader 8

Superficie: [https://hashcodcodespace.dev/ninjatrader8](https://hashcodcodespace.dev/ninjatrader8)

La página entrega `RiskControlCash.cs` para copiarlo en `Documentos\NinjaTrader 8\bin\Custom\Indicators\` y compilarlo con F5. El indicador es el panel del manual: tamaño, stop, objetivo OCO, break even, trailing, límite diario, niveles, copytrading y diario.

En la misma carpeta van tres indicadores más, que solo dibujan: `RccPriorDay.cs` (día anterior), `RccApertura.cs` (apertura de la sesión) y `RccContratos.cs` (contratos que caben en el riesgo). No envían órdenes.

La proyección de la página usa el mismo redondeo hacia abajo que el indicador. `ES=F` lee el gráfico público de Yahoo Finance (el origen de [yfinance](https://github.com/ranaroussi/yfinance), Apache-2.0). `BTC/USDT` lee el ticker público de Binance y, si esa sede no responde, el de Binance.US (los mismos `publicGetTickerPrice` de [CCXT](https://github.com/ccxt/ccxt), MIT). Esta página no envía órdenes.

`RequireLicense` llega en false para que el panel opere al compilar. La barra de licencia del manual aparece si esa propiedad se pone en true.

La misma fuente sirve el sitio alojado y el escritorio local. No hay copia en `local-app/desktop`.

El archivo no se compiló contra los ensamblados de NinjaTrader en esta sesión: esa compilación es F5 dentro de NinjaTrader, en simulación.
