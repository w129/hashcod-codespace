# Risk Control Cash en NinjaTrader 8

Superficie: [https://hashcodcodespace.dev/ninjatrader8](https://hashcodcodespace.dev/ninjatrader8)

La página entrega `TraderAssistant.cs` para copiarlo en `Documentos\NinjaTrader 8\bin\Custom\Indicators\` y compilarlo con F5. El indicador es el panel del manual: tamaño, stop, objetivo OCO, break even, trailing, límite diario, niveles, copytrading y diario.

`TraderAssistantV2.cs` es el plano dibujado sobre el gráfico: tamaño por dinero o porcentaje, hasta cinco objetivos, stop real visible (inicial, break even o trailing), copytrading a cuentas seguidoras y el degradado Titanium Mist en el panel. Ninguna orden sale sin autorizar y sin la ventana de confirmación. El micro se sugiere; no cambia el instrumento ni la cantidad de Chart Trader. Esta sesión no compiló el archivo con F5 (no hay ensamblados de NinjaTrader aquí).

En la misma carpeta van tres indicadores base que solo dibujan (`RccPriorDay.cs`, `RccApertura.cs` y `RccContratos.cs`) más **200 indicadores adicionales** en `ninjatrader8/scripts/` organizados en 10 categorías (Tendencia, Momento, Volatilidad, Volumen, Estructura, Velas, Riesgo, Sesiones, Estadística y Multi-Mercado). Ninguno de estos 203 indicadores auxiliares envía órdenes (`CreateOrder` está prohibido y verificado por pruebas).

El catálogo tipado (`ninjatrader8/scripts-catalog.json`, con 204 scripts y hashes SHA-256) y los 200 archivos `.cs` se generan y validan en desarrollo mediante `tools/nt8-serde-catalog/` usando Rust y [`serde-rs/serde`](https://github.com/serde-rs/serde.git) (`MIT OR Apache-2.0`), sin acoplar Rust al runtime alojado ni al escritorio.

La proyección de la página usa el mismo redondeo hacia abajo que el indicador. `ES=F` lee el gráfico público de Yahoo Finance (el origen de [yfinance](https://github.com/ranaroussi/yfinance), Apache-2.0). `BTC/USDT` lee el ticker público de Binance y, si esa sede no responde, el de Binance.US (los mismos `publicGetTickerPrice` de [CCXT](https://github.com/ccxt/ccxt), MIT). Esta página no envía órdenes.

`RequireLicense` llega en false para que el panel opere al compilar. La barra de licencia del manual aparece si esa propiedad se pone en true.

La interfaz se compila desde `center-empty-state-build/ninjatrader8/` hacia `ninjatrader8/panel.bundle.js` usando React 19, Motion (primitivas estilo Animate UI: botón de copiado, pestañas deslizantes y acordeón), Radix UI y Lucide sobre un fondo blanco con puntos negros. Cada script se presenta en una tarjeta estilo `RepoCard` con búsqueda, filtros por categoría, paginación, copiado, descarga y vista previa de código vía `GET /ninjatrader8/script?file=<Nombre>.cs`. Las tarjetas de biblioteca (variante `outline`) llevan el degradado Moon Ash dentro del cristal. A la derecha del manual hay 200 caras circulares propias (semillas distintas de Nora, Kai, Amir, Cleo, Sam, Priya, Leo y Yuki, los ejemplos de [Inkfolk](https://github.com/mdanassaif/Inkfolk), MIT). El perfil elegido se guarda en `localStorage` (`nt8-profile`) y en `data-nt8-profile` de la página.

La misma fuente sirve el sitio alojado y el escritorio local (`Dockerfile` y `.github/workflows/desktop-release.yml` ejecutan el mismo `npm run build` en `center-empty-state-build` y empaquetan `ninjatrader8/scripts/` y `ninjatrader8/scripts-catalog.json`). No hay copia en `local-app/desktop`.

Los archivos `.cs` no se compilaron contra los ensamblados propietarios de NinjaTrader en esta sesión (esa compilación es F5 dentro de NinjaTrader, en simulación), pero sí se validaron estructuralmente (clase `Indicator`, `OnBarUpdate`, bloque `NinjaScript generated code`, llaves balanceadas, SHA-256 y ausencia de `CreateOrder`).
