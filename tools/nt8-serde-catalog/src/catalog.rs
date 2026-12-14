use crate::schema::{Category, Formula, IndicatorSpec};

fn spec(
    class_name: &str,
    display_name: &str,
    about: &str,
    category: Category,
    is_overlay: bool,
    tags: &[&str],
    formula: Formula,
) -> IndicatorSpec {
    IndicatorSpec {
        class_name: class_name.to_string(),
        display_name: display_name.to_string(),
        about: about.to_string(),
        category,
        is_overlay,
        tags: tags.iter().map(|t| (*t).to_string()).collect(),
        formula,
    }
}

pub fn build_specs() -> Vec<IndicatorSpec> {
    let mut items = Vec::with_capacity(200);

    // =========================================================================
    // 1. TENDENCIA Y MEDIAS (20)
    // =========================================================================
    items.extend([
        spec("RccEmaRibbon", "RCC Cinta Triple EMA", "Tres medias exponenciales (8, 21 y 55) para leer alineación de tendencia y retrocesos dinámicos.", Category::Trend, true, &["ema", "tendencia", "medias"], Formula::TripleEma { fast: 8, mid: 21, slow: 55 }),
        spec("RccVwapBands", "RCC VWAP con Bandas σ", "VWAP de sesión calculado sin requerir Order Flow+ con bandas de ±1σ y ±2σ.", Category::Trend, true, &["vwap", "bandas", "institucional"], Formula::VwapBands { std_mult1: 1.0, std_mult2: 2.0 }),
        spec("RccSuperTrend", "RCC SuperTrend ATR", "Línea dinámica de tendencia basada en ATR con cambio automático alcista/bajista.", Category::Trend, true, &["supertrend", "atr", "stop"], Formula::SuperTrend { atr_period: 10, mult: 3.0 }),
        spec("RccHullSlope", "RCC Hull MA Pendiente", "Media de Hull (HMA) de bajo retraso con cambio de color según su pendiente barra a barra.", Category::Trend, true, &["hma", "pendiente", "tendencia"], Formula::HullSlope { period: 21 }),
        spec("RccKamaTrend", "RCC KAMA Adaptativa", "Media adaptativa de Kaufman que frena en lateral y acelera cuando hay tendencia direccional.", Category::Trend, true, &["kama", "adaptativa", "eficiencia"], Formula::KamaTrend { er_period: 10, fast: 2, slow: 30 }),
        spec("RccTemaCross", "RCC Cruce TEMA", "Cruce de dos Triple EMA (9 y 21) para entradas tempranas con menor retardo.", Category::Trend, true, &["tema", "cruce", "rapida"], Formula::DualMaCross { ma_type: "TEMA".into(), fast: 9, slow: 21 }),
        spec("RccDemaSlope", "RCC DEMA Direccional", "Doble media exponencial (DEMA 20) coloreada en vivo por dirección de la pendiente.", Category::Trend, true, &["dema", "pendiente", "tendencia"], Formula::SingleMaSlope { ma_type: "DEMA".into(), period: 20 }),
        spec("RccWmaCloud", "RCC Nube WMA", "Par de medias ponderadas (10 y 30) para detectar cambios de sesgo intradía.", Category::Trend, true, &["wma", "nube", "sesgo"], Formula::WmaCloud { fast: 10, slow: 30 }),
        spec("RccLinRegChannel", "RCC Canal Regresión Lineal", "Línea de regresión lineal con canales superior e inferior a ±2 desviaciones estándar.", Category::Trend, true, &["regresion", "canal", "desviacion"], Formula::LinRegChannel { period: 25, std_mult: 2.0 }),
        spec("RccIchimokuCloud", "RCC Ichimoku Completo", "Tenkan-sen, Kijun-sen, Senkou Span A y B para estructura de tendencia multi-horizonte.", Category::Trend, true, &["ichimoku", "kumo", "niveles"], Formula::Ichimoku { tenkan: 9, kijun: 26, senkou_b: 52 }),
        spec("RccAlligator", "RCC Alligator Williams", "Mandíbula (13), Dientes (8) y Labios (5) suavizados para detectar despertar de tendencia.", Category::Trend, true, &["alligator", "williams", "smma"], Formula::Alligator { jaw: 13, teeth: 8, lips: 5 }),
        spec("RccParabolicSarPro", "RCC Parabolic SAR", "Parabolic SAR de seguimiento con puntos sobre o bajo el precio para gestionar trailing.", Category::Trend, true, &["sar", "trailing", "tendencia"], Formula::ParabolicSar { accel: 0.02, accel_max: 0.20, accel_step: 0.02 }),
        spec("RccAdxTrend", "RCC ADX y DI+/DI-", "Fuerza direccional ADX con líneas DI+ y DI- y referencia de tendencia fuerte en 25.", Category::Trend, false, &["adx", "di", "fuerza"], Formula::AdxDirectional { period: 14, trend_level: 25 }),
        spec("RccMcGinley", "RCC McGinley Dynamic", "Media dinámica de McGinley que ajusta su velocidad automáticamente a la volatilidad del precio.", Category::Trend, true, &["mcginley", "dinamica", "suavizada"], Formula::McGinleyDynamic { period: 14 }),
        spec("RccAlmaTrend", "RCC ALMA Gaussiana", "Arnaud Legoux Moving Average con ventana gaussiana para máxima suavidad y baja latencia.", Category::Trend, true, &["alma", "gaussiana", "filtro"], Formula::AlmaTrend { period: 20, offset: 0.85, sigma: 6.0 }),
        spec("RccZlEma", "RCC Zero-Lag EMA", "Media exponencial con compensación de retardo mediante proyección de momentum.", Category::Trend, true, &["zlema", "cero-retardo", "rapida"], Formula::ZeroLagEma { period: 20 }),
        spec("RccSmmaRibbon", "RCC Cinta SMMA", "Dos medias suavizadas de Wilder (14 y 50) para filtrar ruido en marcos intradía.", Category::Trend, true, &["smma", "wilder", "filtro"], Formula::SmmaRibbon { fast: 14, slow: 50 }),
        spec("RccGuppyTrend", "RCC Diferencial Guppy", "Mide la compresión y expansión entre medias rápidas de traders y lentas de inversores.", Category::Trend, false, &["guppy", "expansion", "compresion"], Formula::GuppySpread { fast: 10, slow: 45 }),
        spec("RccTrendScore", "RCC Puntaje de Tendencia", "Puntuación de -10 a +10 comparando el cierre actual con los últimos 10 cierres históricos.", Category::Trend, false, &["score", "tendencia", "oscilador"], Formula::TrendScore { lookback: 10 }),
        spec("RccSlopeAngle", "RCC Pendiente Normalizada", "Mide la velocidad de la EMA normalizada por ATR para distinguir tendencia limpia de rango.", Category::Trend, false, &["pendiente", "angulo", "atr"], Formula::MaAngle { period: 20, lookback: 3 }),
    ]);

    // =========================================================================
    // 2. MOMENTO Y OSCILADORES (20)
    // =========================================================================
    items.extend([
        spec("RccRsiZones", "RCC RSI Zonas 70/30", "RSI clásico con zonas de sobrecompra (70), sobreventa (30) y línea media de sesgo en 50.", Category::Momentum, false, &["rsi", "sobrecompra", "momento"], Formula::RsiZones { period: 14, ob: 70.0, os: 30.0 }),
        spec("RccStochRsi", "RCC Estocástico RSI", "Aplica fórmula estocástica sobre el RSI para detectar giros tempranos en retrocesos.", Category::Momentum, false, &["stochrsi", "giro", "oscilador"], Formula::StochRsi { rsi_period: 14, stoch_period: 14, smooth_k: 3 }),
        spec("RccMacdZero", "RCC MACD Histograma", "MACD (12, 26, 9) con línea de señal e histograma coloreado por aceleración.", Category::Momentum, false, &["macd", "histograma", "divergencia"], Formula::MacdHistogram { fast: 12, slow: 26, signal: 9 }),
        spec("RccCciTurbo", "RCC CCI ±100/±200", "Commodity Channel Index con bandas estadísticas ±100 y ±200 para rupturas o excesos.", Category::Momentum, false, &["cci", "ruptura", "extremos"], Formula::CciLevels { period: 20, band: 100.0 }),
        spec("RccWilliamsR", "RCC Williams %R", "Oscilador rápido de rango (-100 a 0) con zonas clave en -20 y -80.", Category::Momentum, false, &["williams", "rango", "rapido"], Formula::WilliamsR { period: 14 }),
        spec("RccMfiFlow", "RCC Money Flow Index", "RSI ponderado por volumen (MFI 14) para validar presión compradora o vendedora.", Category::Momentum, false, &["mfi", "volumen", "flujo"], Formula::MfiFlow { period: 14 }),
        spec("RccRocImpulse", "RCC ROC Impulso %", "Tasa de cambio porcentual (Rate of Change) con línea cero para medir aceleración.", Category::Momentum, false, &["roc", "impulso", "porcentaje"], Formula::RocImpulse { period: 12 }),
        spec("RccMomentumShift", "RCC Momentum Cero", "Diferencia neta de precio frente a N barras con suavizado EMA para cruces limpios.", Category::Momentum, false, &["momentum", "cruce", "aceleracion"], Formula::MomentumShift { period: 14 }),
        spec("RccTrixSignal", "RCC TRIX Triple Suavizado", "Oscilador de triple media exponencial con línea de señal para eliminar falsos quiebres.", Category::Momentum, false, &["trix", "suavizado", "filtro"], Formula::TrixSignal { period: 15, signal: 9 }),
        spec("RccAwesomeOsc", "RCC Awesome Oscillator", "Diferencia entre SMA 5 y SMA 34 del precio medio (HL/2) al estilo Bill Williams.", Category::Momentum, false, &["ao", "williams", "histograma"], Formula::AwesomeOsc { fast: 5, slow: 34 }),
        spec("RccUltimateOsc", "RCC Ultimate Oscillator", "Combina presión compradora en 3 horizontes (7, 14 y 28) para reducir señales falsas.", Category::Momentum, false, &["uo", "multi-horizonte", "divergencia"], Formula::UltimateOsc { p1: 7, p2: 14, p3: 28 }),
        spec("RccFisherTransform", "RCC Fisher Transform", "Transformación gaussiana de Ehlers que afila los puntos de giro del precio.", Category::Momentum, false, &["fisher", "ehlers", "giros"], Formula::FisherTransform { period: 10 }),
        spec("RccStochFast", "RCC Estocástico Rápido", "Líneas %K y %D rápidas para scalping en retrocesos cortos de tendencia.", Category::Momentum, false, &["estocastico", "scalping", "rapido"], Formula::StochFast { k_period: 9, d_period: 3 }),
        spec("RccStochSlow", "RCC Estocástico Lento", "Estocástico suavizado (14, 3, 3) con bandas 80/20 para menor ruido intradía.", Category::Momentum, false, &["estocastico", "suave", "intradia"], Formula::StochSlow { k_period: 14, d_period: 3, smooth: 3 }),
        spec("RccDpoCycle", "RCC DPO Ciclos", "Detrended Price Oscillator que aísla los ciclos cortos removiendo la tendencia larga.", Category::Momentum, false, &["dpo", "ciclos", "oscilador"], Formula::DetrendedPriceOsc { period: 20 }),
        spec("RccCmoChande", "RCC Chande Momentum", "Oscilador CMO de -100 a +100 comparando ganancias y pérdidas puras sin suavizado previo.", Category::Momentum, false, &["cmo", "chande", "momento"], Formula::ChandeMomentum { period: 14 }),
        spec("RccPpoSpread", "RCC PPO Porcentual", "Percentage Price Oscillator comparable entre distintos instrumentos y niveles de precio.", Category::Momentum, false, &["ppo", "porcentual", "macd"], Formula::PpoSpread { fast: 12, slow: 26, signal: 9 }),
        spec("RccRviEnergy", "RCC Relative Vigor Index", "Compara el cierre-apertura contra el rango total de la vela para medir vigor real.", Category::Momentum, false, &["rvi", "vigor", "velas"], Formula::RelativeVigor { period: 10 }),
        spec("RccElderRay", "RCC Elder Ray Bull/Bear", "Poder alcista (High - EMA) y bajista (Low - EMA) de Alexander Elder.", Category::Momentum, false, &["elder", "bull", "bear"], Formula::ElderRay { period: 13 }),
        spec("RccBopPressure", "RCC Balance of Power", "Mide el dominio comprador/vendedor por vela suavizado con SMA.", Category::Momentum, false, &["bop", "presion", "orden"], Formula::BalanceOfPower { smooth: 14 }),
    ]);

    // =========================================================================
    // 3. VOLATILIDAD Y BANDAS (20)
    // =========================================================================
    items.extend([
        spec("RccAtrDynamic", "RCC ATR Dinámico", "Compara ATR rápido (7) contra ATR base (21) para identificar expansión de volatilidad.", Category::Volatility, false, &["atr", "volatilidad", "ratio"], Formula::AtrRatio { fast: 7, slow: 21 }),
        spec("RccBollingerWidth", "RCC Ancho de Bollinger", "Mide la compresión porcentual de las Bandas de Bollinger para anticipar explosiones.", Category::Volatility, false, &["bollinger", "squeeze", "ancho"], Formula::BollingerWidth { period: 20, mult: 2.0 }),
        spec("RccKeltnerChannels", "RCC Canales de Keltner", "EMA 20 con canales superior e inferior a ±2 ATR para pullbacks y rupturas.", Category::Volatility, true, &["keltner", "canal", "atr"], Formula::KeltnerChannels { period: 20, mult: 2.0 }),
        spec("RccDonchianBreakout", "RCC Canal Donchian 20", "Máximo, mínimo y punto medio de las últimas 20 barras para rupturas clásicas.", Category::Volatility, true, &["donchian", "ruptura", "canal"], Formula::DonchianBreakout { period: 20 }),
        spec("RccTtmSqueeze", "RCC Compresión BB/Keltner", "Detecta cuando Bollinger entra dentro de Keltner (squeeze) y grafica el momentum de salida.", Category::Volatility, false, &["squeeze", "bollinger", "keltner"], Formula::TtmSqueeze { period: 20, bb_mult: 2.0, kc_mult: 1.5 }),
        spec("RccNatrPercent", "RCC NATR Porcentual", "ATR normalizado como porcentaje del precio de cierre para comparar mercados.", Category::Volatility, false, &["natr", "porcentaje", "volatilidad"], Formula::NatrPercent { period: 14 }),
        spec("RccStdDevChannel", "RCC Bandas Desviación Std", "SMA 20 con bandas dinámicas de desviación estándar a ±2σ.", Category::Volatility, true, &["stddev", "bandas", "sigma"], Formula::StdDevChannel { period: 20, mult: 2.0 }),
        spec("RccChaikinVolatility", "RCC Volatilidad Chaikin", "Tasa de cambio del rango High-Low suavizado por EMA para detectar techos y suelos.", Category::Volatility, false, &["chaikin", "rango", "volatilidad"], Formula::ChaikinVolatility { ema_period: 10, roc_period: 10 }),
        spec("RccTrueRangeSpike", "RCC Picos de True Range", "Señala barras cuyo True Range supera 2 veces el ATR promedio.", Category::Volatility, false, &["truerange", "pico", "expansion"], Formula::TrueRangeSpike { period: 14, mult: 2.0 }),
        spec("RccUlcerIndex", "RCC Ulcer Index", "Mide la profundidad y duración de retrocesos recientes respecto al máximo de N barras.", Category::Volatility, false, &["ulcer", "drawdown", "riesgo"], Formula::UlcerIndex { period: 14 }),
        spec("RccHistoricalVol", "RCC Volatilidad Histórica", "Desviación estándar anualizada de los retornos logarítmicos en ventana móvil.", Category::Volatility, false, &["hv", "anualizada", "log"], Formula::HistoricalVol { period: 20 }),
        spec("RccMassIndex", "RCC Mass Index Reversión", "Suma de razones EMA del rango para detectar abultamientos de reversión sobre 27.", Category::Volatility, false, &["massindex", "reversion", "rango"], Formula::MassIndex { ema_period: 9, sum_period: 25 }),
        spec("RccRangeExpansion", "RCC Expansión de Rango", "Ratio entre el rango de la barra actual y el rango medio de 20 barras.", Category::Volatility, false, &["rango", "expansion", "barras"], Formula::RangeExpansion { period: 20, mult: 1.5 }),
        spec("RccInsideBarRange", "RCC Compresión Inside Bars", "Cuenta barras internas consecutivas para detectar acumulaciones antes de ruptura.", Category::Volatility, false, &["insidebar", "compresion", "ruptura"], Formula::InsideBarCompression { min_bars: 2 }),
        spec("RccNr7Detector", "RCC Detector NR7", "Marca en el gráfico la barra con el rango más estrecho de las últimas 7 sesiones/barras.", Category::Volatility, true, &["nr7", "estrecho", "breakout"], Formula::NarrowRange { lookback: 7 }),
        spec("RccNr4Detector", "RCC Detector NR4", "Marca la barra con el rango más estrecho de las últimas 4 barras para gatillos rápidos.", Category::Volatility, true, &["nr4", "compresion", "rapido"], Formula::NarrowRange { lookback: 4 }),
        spec("RccAtrStopLong", "RCC Trailing Stop ATR Largo", "Chandelier Exit alcista (Máximo N - mult*ATR) para proteger posiciones largas.", Category::Volatility, true, &["chandelier", "trailing", "largo"], Formula::ChandelierStop { period: 22, mult: 3.0, is_long: true }),
        spec("RccAtrStopShort", "RCC Trailing Stop ATR Corto", "Chandelier Exit bajista (Mínimo N + mult*ATR) para proteger posiciones cortas.", Category::Volatility, true, &["chandelier", "trailing", "corto"], Formula::ChandelierStop { period: 22, mult: 3.0, is_long: false }),
        spec("RccVolRegime", "RCC Régimen de Volatilidad", "Clasifica el mercado en baja (-1), normal (0) o alta volatilidad (+1) según ATR rápido/lento.", Category::Volatility, false, &["regimen", "filtro", "volatilidad"], Formula::VolRegime { fast: 10, slow: 50 }),
        spec("RccEnvelopeBands", "RCC Bandas Envelope %", "Bandas porcentuales fijas alrededor de la SMA 20 para detectar estiramientos extremos.", Category::Volatility, true, &["envelope", "porcentaje", "bandas"], Formula::PercentEnvelope { period: 20, pct: 1.0 }),
    ]);

    // =========================================================================
    // 4. VOLUMEN Y FLUJO (20)
    // =========================================================================
    items.extend([
        spec("RccRelativeVolume", "RCC Volumen Relativo (RVOL)", "Divide el volumen de la barra actual entre la media de 20 barras con línea de pico en 2.0x.", Category::Volume, false, &["rvol", "volumen", "institucional"], Formula::RelativeVolume { period: 20, spike_mult: 2.0 }),
        spec("RccObvTrend", "RCC OBV con Señal", "On-Balance Volume acompañado de su EMA de 21 periodos para confirmar tendencia.", Category::Volume, false, &["obv", "acumulacion", "tendencia"], Formula::ObvSignal { signal_period: 21 }),
        spec("RccVwapDelta", "RCC Distancia al VWAP (ATR)", "Mide cuántas veces el ATR se alejó el precio respecto al VWAP de sesión.", Category::Volume, false, &["vwap", "extension", "atr"], Formula::VwapAtrDistance { atr_period: 14 }),
        spec("RccChaikinMoneyFlow", "RCC Chaikin Money Flow", "CMF de 20 periodos para medir flujo neto comprador o vendedor ponderado por cierre.", Category::Volume, false, &["cmf", "flujo", "acumulacion"], Formula::ChaikinMoneyFlow { period: 20 }),
        spec("RccAccumDist", "RCC Acumulación/Distribución", "Línea A/D clásica con media móvil de señal para detectar divergencias.", Category::Volume, false, &["ad", "acumulacion", "distribucion"], Formula::AccumDistSignal { signal_period: 20 }),
        spec("RccVolumeSpike", "RCC Picos de Volumen", "Destaca en el gráfico las barras con volumen superior a 2.2x su promedio reciente.", Category::Volume, true, &["pico", "volumen", "alerta"], Formula::VolumeSpike { period: 20, mult: 2.2 }),
        spec("RccForceIndex", "RCC Elder Force Index", "Combina cambio de precio y volumen suavizados por EMA 13 para confirmar impulsos.", Category::Volume, false, &["force", "elder", "volumen"], Formula::ForceIndex { period: 13 }),
        spec("RccEaseOfMovement", "RCC Ease of Movement", "Oscilador EMV de Arms que mide cuánta facilidad tiene el precio para moverse por unidad de volumen.", Category::Volume, false, &["emv", "eficiencia", "volumen"], Formula::EaseOfMovement { period: 14 }),
        spec("RccKlingerOsc", "RCC Oscilador Klinger", "KVO de flujo de volumen de largo vs corto plazo con línea de señal EMA 13.", Category::Volume, false, &["klinger", "flujo", "oscilador"], Formula::KlingerVolume { fast: 34, slow: 55, signal: 13 }),
        spec("RccVolumeOsc", "RCC Oscilador de Volumen", "Diferencia porcentual entre EMA rápida (5) y lenta (20) del volumen.", Category::Volume, false, &["volumen", "oscilador", "confirmacion"], Formula::VolumeOsc { fast: 5, slow: 20 }),
        spec("RccVptTrend", "RCC Volume Price Trend", "Acumula volumen proporcional al retorno porcentual de cada barra con línea de señal.", Category::Volume, false, &["vpt", "tendencia", "volumen"], Formula::VolumePriceTrend { signal_period: 20 }),
        spec("RccNviIndex", "RCC Negative Volume Index", "Rastrea el movimiento en días/barras donde el volumen cae (flujo institucional tranquilo).", Category::Volume, false, &["nvi", "smartmoney", "volumen"], Formula::NegativeVolumeIndex { signal_period: 25 }),
        spec("RccPviIndex", "RCC Positive Volume Index", "Rastrea el movimiento en barras donde el volumen aumenta respecto a la barra previa.", Category::Volume, false, &["pvi", "participacion", "volumen"], Formula::PositiveVolumeIndex { signal_period: 25 }),
        spec("RccTickDeltaProxy", "RCC Delta Proxy por Barra", "Estima el delta comprador/vendedor por ubicación del cierre dentro del rango por volumen.", Category::Volume, false, &["delta", "proxy", "orderflow"], Formula::BarDeltaProxy { smooth: 3 }),
        spec("RccCumDeltaProxy", "RCC Delta Acumulado Sesión", "Acumula el delta estimado desde el inicio de cada sesión sin requerir feed Level 2.", Category::Volume, false, &["cvd", "sesion", "orderflow"], Formula::CumDeltaProxy {}),
        spec("RccVwapSlope", "RCC Pendiente del VWAP", "Mide el ritmo de inclinación del VWAP en ticks por barra para validar tendencia.", Category::Volume, false, &["vwap", "pendiente", "sesion"], Formula::VwapSlope { lookback: 5 }),
        spec("RccVolWeightedEma", "RCC Media VWMA 20", "Media móvil ponderada por volumen (VWMA) sobre el gráfico para niveles dinámicos.", Category::Volume, true, &["vwma", "media", "volumen"], Formula::VwmaTrend { period: 20 }),
        spec("RccClimaxVolume", "RCC Volumen de Clímax", "Marca barras de rango amplio y volumen extremo que suelen señalar agotamiento.", Category::Volume, true, &["climax", "agotamiento", "volumen"], Formula::ClimaxVolume { period: 20, vol_mult: 2.5, range_mult: 1.8 }),
        spec("RccDryUpVolume", "RCC Secado de Volumen", "Identifica retrocesos con volumen inferior al 45% de la media (baja oferta/demanda).", Category::Volume, true, &["dryup", "pullback", "volumen"], Formula::DryUpVolume { period: 20, low_mult: 0.45 }),
        spec("RccVolumeRatio", "RCC Ratio Volumen Alcista/Bajista", "Proporción móvil de volumen en velas alcistas frente a velas bajistas.", Category::Volume, false, &["ratio", "presion", "volumen"], Formula::UpDownVolumeRatio { period: 14 }),
    ]);

    // =========================================================================
    // 5. ESTRUCTURA Y NIVELES (20)
    // =========================================================================
    items.extend([
        spec("RccOpeningRange5", "RCC Rango Apertura 5m", "Dibuja máximo, mínimo y punto medio de los primeros 5 minutos de sesión.", Category::Structure, true, &["orb", "5m", "apertura"], Formula::OpeningRange { minutes: 5, show_ext: false }),
        spec("RccOpeningRange15", "RCC Rango Apertura 15m", "Dibuja el Opening Range de 15 minutos con punto medio de equilibrio.", Category::Structure, true, &["orb", "15m", "apertura"], Formula::OpeningRange { minutes: 15, show_ext: true }),
        spec("RccOpeningRange30", "RCC Rango Apertura 30m", "Rango de apertura de 30 minutos con extensiones de proyección de 1x.", Category::Structure, true, &["orb", "30m", "apertura"], Formula::OpeningRange { minutes: 30, show_ext: true }),
        spec("RccInitialBalance", "RCC Initial Balance 60m", "Primera hora de sesión (IB High / IB Low) más extensiones de 1.5x y 2.0x.", Category::Structure, true, &["ib", "marketprofile", "niveles"], Formula::OpeningRange { minutes: 60, show_ext: true }),
        spec("RccFloorPivots", "RCC Pivotes Clásicos", "Calcula Punto Pivote, R1, R2, S1 y S2 diarios con el máximo, mínimo y cierre previo.", Category::Structure, true, &["pivotes", "soportes", "resistencias"], Formula::FloorPivots { mode: "Classic".into() }),
        spec("RccCamarillaPivots", "RCC Pivotes Camarilla", "Niveles intradía Camarilla H3, H4, L3 y L4 para reversiones y rupturas de rango.", Category::Structure, true, &["camarilla", "pivotes", "intradia"], Formula::FloorPivots { mode: "Camarilla".into() }),
        spec("RccWoodiePivots", "RCC Pivotes Woodie", "Pivotes diarios Woodie dando doble peso al precio de cierre de la sesión previa.", Category::Structure, true, &["woodie", "pivotes", "diario"], Formula::FloorPivots { mode: "Woodie".into() }),
        spec("RccFibonacciPivots", "RCC Pivotes Fibonacci", "Soportes y resistencias proyectados con ratios 0.382, 0.618 y 1.000 desde el pivote.", Category::Structure, true, &["fibonacci", "pivotes", "niveles"], Formula::FloorPivots { mode: "Fibonacci".into() }),
        spec("RccWeeklyLevels", "RCC Niveles Semana Previa", "Traza máximo, mínimo y punto medio de la semana anterior como imanes de liquidez.", Category::Structure, true, &["semanal", "liquidez", "niveles"], Formula::WeeklyLevels {}),
        spec("RccAsianRange", "RCC Rango Sesión Asia", "Captura el máximo y mínimo del rango asiático (18:00–02:00) para barridos en Londres/NY.", Category::Structure, true, &["asia", "sesion", "rango"], Formula::SessionRange { start_hhmm: 1800, end_hhmm: 200, label: "Asia".into() }),
        spec("RccLondonRange", "RCC Rango Sesión Londres", "Registra el máximo y mínimo de la sesión de Londres (03:00–08:00) sobre el gráfico.", Category::Structure, true, &["londres", "sesion", "rango"], Formula::SessionRange { start_hhmm: 300, end_hhmm: 800, label: "Londres".into() }),
        spec("RccNyMidpoint", "RCC Equilibrio 50% Intradía", "Línea dinámica en el 50% exacto entre el máximo y mínimo de la sesión actual.", Category::Structure, true, &["equilibrio", "50%", "intradia"], Formula::IntradayMidpoint {}),
        spec("RccSwingHighLow", "RCC Swings Fractales", "Detecta y traza los últimos pivotes estructurales Swing High y Swing Low confirmados.", Category::Structure, true, &["swings", "fractales", "estructura"], Formula::SwingHighLow { strength: 5 }),
        spec("RccBosStructure", "RCC Quiebre Estructura (BOS)", "Señala rupturas alcistas o bajistas por encima/debajo del último swing confirmado.", Category::Structure, true, &["bos", "estructura", "smc"], Formula::BreakOfStructure { strength: 5 }),
        spec("RccRoundNumbers", "RCC Niveles Psicológicos", "Dibuja niveles redondos institucionales (ej. cada 25 o 50 puntos) alrededor del precio.", Category::Structure, true, &["psicologicos", "redondos", "grilla"], Formula::RoundNumbers { step_points: 25.0 }),
        spec("RccGapLevels", "RCC Hueco de Apertura (Gap)", "Marca el cierre previo y la apertura actual resaltando el tamaño del hueco en puntos.", Category::Structure, true, &["gap", "apertura", "cierre"], Formula::OvernightGap {}),
        spec("RccPriorDayMid", "RCC Punto Medio Día Previo", "Dibuja el 50% del rango del día anterior junto con su máximo y mínimo.", Category::Structure, true, &["diaprevio", "50%", "niveles"], Formula::PriorDayMidpoint {}),
        spec("RccDayRangePct", "RCC Uso del Rango Diario %", "Mide qué porcentaje del rango promedio diario (ADR 14) ya consumió la sesión.", Category::Structure, false, &["adr", "rango", "agotamiento"], Formula::DayRangeAdrPct { adr_days: 14 }),
        spec("RccQuarterLevels", "RCC Cuartos de Rango 25/75", "Divide el rango del día en 25%, 50% y 75% para lectura rápida de zonas operativas.", Category::Structure, true, &["cuartos", "niveles", "intradia"], Formula::QuarterLevels {}),
        spec("RccPremDiscount", "RCC Zona Premium/Discount", "Oscilador de 0 a 100 indicando si el precio cotiza caro (Premium) o barato (Discount).", Category::Structure, false, &["premium", "discount", "smc"], Formula::PremiumDiscount { lookback: 40 }),
    ]);

    // =========================================================================
    // 6. VELAS Y ACCIÓN DEL PRECIO (20)
    // =========================================================================
    items.extend([
        spec("RccPinBar", "RCC Detector Pin Bar", "Identifica martillos y estrellas fugaces con mecha dominante superior a 2.2x el cuerpo.", Category::PriceAction, true, &["pinbar", "mecha", "reversion"], Formula::PinBarDetector { wick_ratio: 2.2 }),
        spec("RccEngulfing", "RCC Velas Envolventes", "Señala patrones Bullish y Bearish Engulfing con cuerpo real significativo.", Category::PriceAction, true, &["engulfing", "envolvente", "velas"], Formula::EngulfingDetector { min_body_pct: 0.55 }),
        spec("RccInsideBar", "RCC Detector Inside Bar", "Marca velas contenidas completamente dentro del rango de la vela anterior.", Category::PriceAction, true, &["insidebar", "pausa", "ruptura"], Formula::InsideBarDetector {}),
        spec("RccOutsideBar", "RCC Detector Outside Bar", "Marca velas envolventes de rango completo (High mayor y Low menor que la previa).", Category::PriceAction, true, &["outsidebar", "expansion", "reversion"], Formula::OutsideBarDetector {}),
        spec("RccDojiScanner", "RCC Escáner Doji", "Detecta velas de indecisión Doji cuyo cuerpo representa menos del 10% del rango.", Category::PriceAction, true, &["doji", "indecision", "velas"], Formula::DojiScanner { max_body_pct: 0.10 }),
        spec("RccThreeBarPlay", "RCC Patrón Three-Bar Play", "Detecta vela de ignición, barra de pausa contenida y ruptura de continuación.", Category::PriceAction, true, &["threebar", "continuacion", "setup"], Formula::ThreeBarPlay { atr_period: 14 }),
        spec("RccFvgDetector", "RCC Fair Value Gaps (FVG)", "Detecta ineficiencias de 3 velas (gaps alcistas y bajistas) filtradas por ticks mínimos.", Category::PriceAction, true, &["fvg", "imbalance", "smc"], Formula::FairValueGap { min_ticks: 4 }),
        spec("RccOrderBlock", "RCC Order Blocks Proxy", "Marca la última vela contraria previa a un desplazamiento impulsivo superior a 1.8 ATR.", Category::PriceAction, true, &["orderblock", "impulso", "smc"], Formula::OrderBlockDetector { atr_period: 14, impulse_mult: 1.8 }),
        spec("RccBodyRatio", "RCC Fuerza de Cuerpo %", "Mide el porcentaje de cuerpo real frente al rango total suavizado en 5 barras.", Category::PriceAction, false, &["cuerpo", "fuerza", "velas"], Formula::BodyRatioMeter { smooth: 5 }),
        spec("RccWickRejection", "RCC Rechazo de Mechas", "Compara la presión de rechazo en mecha inferior vs superior durante las últimas N velas.", Category::PriceAction, false, &["mechas", "rechazo", "presion"], Formula::WickRejectionMeter { period: 10 }),
        spec("RccHeikinAshiSmooth", "RCC Heikin-Ashi Suavizado", "Cierre y apertura Heikin-Ashi suavizados con EMA para visualizar tendencias sin ruido.", Category::PriceAction, true, &["heikinashi", "suavizado", "tendencia"], Formula::HeikinAshiSmooth { period: 6 }),
        spec("RccMarubozu", "RCC Velas Marubozu", "Identifica velas de convicción casi sin mechas (cuerpo > 82% del rango).", Category::PriceAction, true, &["marubozu", "impulso", "conviccion"], Formula::MarubozuDetector { min_body_pct: 0.82 }),
        spec("RccMorningEveningStar", "RCC Estrella Mañana/Tarde", "Detecta secuencias de 3 velas de giro clásico en extremos de movimiento.", Category::PriceAction, true, &["estrella", "reversion", "velas"], Formula::StarReversalDetector { max_mid_body_pct: 0.25 }),
        spec("RccTweezerPattern", "RCC Patrón Pinzas (Tweezer)", "Señala techos o suelos gemelos con extremos separados por muy pocos ticks.", Category::PriceAction, true, &["tweezer", "doble", "giro"], Formula::TweezerDetector { tolerance_ticks: 2 }),
        spec("RccConsecutiveBars", "RCC Rachas de Velas", "Cuenta cuántas velas alcistas (+) o bajistas (-) consecutivas acumula el gráfico.", Category::PriceAction, false, &["rachas", "consecutivas", "agotamiento"], Formula::ConsecutiveBarsCounter {}),
        spec("RccBreakoutBar", "RCC Barra de Ruptura", "Marca cierres limpios que rompen el máximo o mínimo de las últimas 20 barras.", Category::PriceAction, true, &["ruptura", "breakout", "cierres"], Formula::BreakoutBarDetector { lookback: 20 }),
        spec("RccPullbackDepth", "RCC Profundidad Pullback %", "Calcula el retroceso porcentual del precio respecto al rango de las últimas 20 barras.", Category::PriceAction, false, &["pullback", "retroceso", "fibonacci"], Formula::PullbackDepth { lookback: 20 }),
        spec("RccImpulseWave", "RCC Velas de Impulso ATR", "Resalta desplazamientos fuertes cuyo cuerpo supera 1.6 veces el ATR.", Category::PriceAction, true, &["impulso", "atr", "desplazamiento"], Formula::ImpulseWaveDetector { atr_period: 14, mult: 1.6 }),
        spec("RccLiquiditySweep", "RCC Barrido de Liquidez", "Detecta velas que barren el máximo/mínimo de 20 barras y cierran de regreso dentro del rango.", Category::PriceAction, true, &["liquidez", "sweep", "trampa"], Formula::LiquiditySweep { lookback: 20 }),
        spec("RccMicroDouble", "RCC Micro Doble Techo/Suelo", "Identifica pruebas repetidas a un mismo nivel extremo dentro de la ventana reciente.", Category::PriceAction, true, &["dobletecho", "doblesuelo", "soporte"], Formula::MicroDoubleDetector { lookback: 12, tolerance_ticks: 3 }),
    ]);

    // =========================================================================
    // 7. GESTIÓN DE RIESGO Y POSICIÓN (20)
    // =========================================================================
    items.extend([
        spec("RccRiskRewardBox", "RCC Panel Ratio R:R", "Muestra en esquina del gráfico el ratio riesgo/beneficio, riesgo en $ y ganancia objetivo.", Category::Risk, true, &["rr", "riesgo", "panel"], Formula::RiskHud { hud_mode: "RiskReward".into(), param_a: 20.0, param_b: 40.0, param_c: 1.0 }),
        spec("RccDailyPnlHud", "RCC Monitor Rango & Riesgo", "HUD compacto con riesgo por contrato, stop ATR sugerido y límite diario configurado.", Category::Risk, true, &["hud", "limite", "diario"], Formula::RiskHud { hud_mode: "DailyGuard".into(), param_a: 500.0, param_b: 14.0, param_c: 1.5 }),
        spec("RccDrawdownMeter", "RCC Medidor de Drawdown", "Calcula en porcentaje la caída desde el máximo móvil de N barras sobre el precio.", Category::Risk, false, &["drawdown", "caida", "riesgo"], Formula::RiskHud { hud_mode: "Drawdown".into(), param_a: 50.0, param_b: 0.0, param_c: 0.0 }),
        spec("RccMaxLossGuard", "RCC Alerta Límite Diario", "Calcula cuántos stops completos caben dentro de tu pérdida máxima diaria permitida.", Category::Risk, true, &["maxloss", "candado", "riesgo"], Formula::RiskHud { hud_mode: "MaxLossBudget".into(), param_a: 500.0, param_b: 20.0, param_c: 2.0 }),
        spec("RccAtrStopCalc", "RCC Calculadora Stop ATR", "Muestra en vivo el stop en ticks, puntos y dólares equivalente a 1.5x ATR por contrato.", Category::Risk, true, &["atr", "stop", "dolares"], Formula::RiskHud { hud_mode: "AtrStopDollars".into(), param_a: 14.0, param_b: 1.5, param_c: 250.0 }),
        spec("RccTickValueHud", "RCC Ficha del Instrumento", "Muestra TickSize, valor por tick, valor por punto y nombre del instrumento activo.", Category::Risk, true, &["tickvalue", "instrumento", "info"], Formula::RiskHud { hud_mode: "InstrumentInfo".into(), param_a: 1.0, param_b: 0.0, param_c: 0.0 }),
        spec("RccBreakevenLine", "RCC Nivel Break Even + Fee", "Calcula los ticks necesarios para cubrir comisiones ida y vuelta al mover a break even.", Category::Risk, true, &["breakeven", "comisiones", "ticks"], Formula::RiskHud { hud_mode: "BreakevenFee".into(), param_a: 4.5, param_b: 1.0, param_c: 0.0 }),
        spec("RccPositionHeat", "RCC Calor de Posición %", "Muestra el porcentaje exacto de cuenta expuesto según saldo, contratos y stop en puntos.", Category::Risk, true, &["heat", "exposicion", "cuenta"], Formula::RiskHud { hud_mode: "PositionHeat".into(), param_a: 50000.0, param_b: 2.0, param_c: 20.0 }),
        spec("RccKellySizing", "RCC Criterio Kelly Fraccional", "Calcula el porcentaje óptimo de riesgo con Half-Kelly a partir de tu Win Rate y R:R.", Category::Risk, true, &["kelly", "sizing", "estadistica"], Formula::RiskHud { hud_mode: "Kelly".into(), param_a: 48.0, param_b: 2.0, param_c: 0.5 }),
        spec("RccFixedFractional", "RCC Tabla Riesgo Fraccional", "Muestra contratos exactos para 0.25%, 0.50% y 1.00% de riesgo con el stop actual.", Category::Risk, true, &["fraccional", "contratos", "tabla"], Formula::RiskHud { hud_mode: "FractionalTable".into(), param_a: 50000.0, param_b: 20.0, param_c: 0.5 }),
        spec("RccMarginEstimator", "RCC Estimador de Margen", "Calcula el máximo de contratos permitidos según capital disponible y margen por contrato.", Category::Risk, true, &["margen", "capital", "futuros"], Formula::RiskHud { hud_mode: "MarginCap".into(), param_a: 5000.0, param_b: 500.0, param_c: 0.8 }),
        spec("RccVolatilityTarget", "RCC Sizing por Volatilidad", "Ajusta la cantidad sugerida de contratos para mantener constante el riesgo en dólares con ATR.", Category::Risk, true, &["voltarget", "atr", "sizing"], Formula::RiskHud { hud_mode: "VolSizing".into(), param_a: 250.0, param_b: 14.0, param_c: 1.5 }),
        spec("RccWinRateNeeded", "RCC Win Rate Mínimo", "Calcula la tasa de acierto mínima necesaria para ser rentable con tu R:R objetivo.", Category::Risk, true, &["winrate", "esperanza", "matematicas"], Formula::RiskHud { hud_mode: "MinWinRate".into(), param_a: 2.0, param_b: 0.0, param_c: 0.0 }),
        spec("RccExpectancyHud", "RCC Esperanza Matemática", "Muestra la esperanza en R por operación a partir de tu win rate y relación riesgo/beneficio.", Category::Risk, true, &["esperanza", "expectancy", "edge"], Formula::RiskHud { hud_mode: "Expectancy".into(), param_a: 45.0, param_b: 2.2, param_c: 200.0 }),
        spec("RccRMultipleLevels", "RCC Proyección 1R / 2R / 3R", "Traza objetivos 1R, 2R y 3R sobre el gráfico a partir de la apertura y un stop en puntos.", Category::Risk, true, &["rmultiple", "objetivos", "niveles"], Formula::RiskHud { hud_mode: "RMultiples".into(), param_a: 20.0, param_b: 0.0, param_c: 0.0 }),
        spec("RccTrailingBuffer", "RCC Colchón Trailing Dinámico", "Sugiere distancia de trailing stop en puntos y ticks adaptada al ATR de 14 barras.", Category::Risk, true, &["trailing", "colchon", "atr"], Formula::RiskHud { hud_mode: "TrailingGuide".into(), param_a: 14.0, param_b: 1.2, param_c: 0.0 }),
        spec("RccLossStreakCalc", "RCC Impacto Racha Negativa", "Estima la caída acumulada de cuenta ante 3, 5 y 8 pérdidas consecutivas.", Category::Risk, true, &["rachas", "drawdown", "proteccion"], Formula::RiskHud { hud_mode: "LossStreak".into(), param_a: 50000.0, param_b: 0.5, param_c: 0.0 }),
        spec("RccProfitLockZone", "RCC Zona Bloqueo Beneficio", "Calcula el piso de protección de ganancias diarias para asegurar tu objetivo de sesión.", Category::Risk, true, &["profitlock", "objetivo", "sesion"], Formula::RiskHud { hud_mode: "ProfitLock".into(), param_a: 1000.0, param_b: 60.0, param_c: 0.0 }),
        spec("RccScaleOutPlan", "RCC Plan Salidas Parciales", "Reparte contratos en 3 objetivos parciales (1R, 2R y runner) con ganancia ponderada.", Category::Risk, true, &["scaleout", "parciales", "contratos"], Formula::RiskHud { hud_mode: "ScaleOut".into(), param_a: 3.0, param_b: 20.0, param_c: 0.0 }),
        spec("RccSessionRiskCap", "RCC Presupuesto Riesgo Sesión", "Divide tu límite diario en cupos por operación (ej. 3 balas de riesgo controlado).", Category::Risk, true, &["cupos", "disciplina", "riesgo"], Formula::RiskHud { hud_mode: "SessionBullets".into(), param_a: 450.0, param_b: 3.0, param_c: 20.0 }),
    ]);

    // =========================================================================
    // 8. SESIONES Y TIEMPO (20)
    // =========================================================================
    items.extend([
        spec("RccBarCountdown", "RCC Reloj de Barra", "Muestra la hora de la barra actual y duración transcurrida en la esquina superior derecha.", Category::Sessions, true, &["reloj", "barra", "tiempo"], Formula::SessionWindow { window_mode: "BarClock".into(), start_hhmm: 0, end_hhmm: 2359 }),
        spec("RccSessionClock", "RCC Etiqueta de Sesión", "Identifica en pantalla si la barra actual corresponde a Asia, Londres o Nueva York.", Category::Sessions, true, &["sesion", "asia", "londres", "ny"], Formula::SessionWindow { window_mode: "SessionLabel".into(), start_hhmm: 0, end_hhmm: 2359 }),
        spec("RccKillzones", "RCC Killzones NY / Londres", "Resalta con fondo sutil las ventanas institucionales de Londres (02–05) y NY (08–11).", Category::Sessions, true, &["killzone", "ict", "horarios"], Formula::SessionWindow { window_mode: "Killzones".into(), start_hhmm: 800, end_hhmm: 1100 }),
        spec("RccPowerHour", "RCC Power Hour RTH", "Resalta la última hora de sesión regular americana (15:00–16:00) de alta liquidez.", Category::Sessions, true, &["powerhour", "cierre", "rth"], Formula::SessionWindow { window_mode: "Highlight".into(), start_hhmm: 1500, end_hhmm: 1600 }),
        spec("RccOpenDriveWindow", "RCC Ventana Open Drive", "Marca los primeros 30 minutos de apertura regular americana (09:30–10:00).", Category::Sessions, true, &["opendrive", "apertura", "ny"], Formula::SessionWindow { window_mode: "Highlight".into(), start_hhmm: 930, end_hhmm: 1000 }),
        spec("RccLunchLull", "RCC Pausa de Mediodía", "Advierte visualmente la franja de baja liquidez del almuerzo NY (12:00–13:30).", Category::Sessions, true, &["mediodia", "filtro", "liquidez"], Formula::SessionWindow { window_mode: "Caution".into(), start_hhmm: 1200, end_hhmm: 1330 }),
        spec("RccNewsBuffer", "RCC Ventana Noticias 08:30", "Resalta la franja crítica de publicación de datos macro (08:25–08:40).", Category::Sessions, true, &["noticias", "macro", "riesgo"], Formula::SessionWindow { window_mode: "Caution".into(), start_hhmm: 825, end_hhmm: 840 }),
        spec("RccDayOfWeekStats", "RCC Rango por Día Semana", "Muestra en pantalla el rango acumulado del día junto al día de la semana activo.", Category::Sessions, true, &["estadistica", "dia", "rango"], Formula::SessionWindow { window_mode: "DayOfWeek".into(), start_hhmm: 0, end_hhmm: 2359 }),
        spec("RccHourlyRange", "RCC Rango Horario", "Mide el rango de la hora actual en puntos comparado con la hora anterior.", Category::Sessions, false, &["horario", "rango", "volatilidad"], Formula::SessionWindow { window_mode: "HourlyRange".into(), start_hhmm: 0, end_hhmm: 2359 }),
        spec("RccPreMarketHighLow", "RCC Máximo/Mínimo Pre-Market", "Traza los extremos construidos antes de las 09:30 como referencias de apertura.", Category::Sessions, true, &["premarket", "niveles", "apertura"], Formula::SessionWindow { window_mode: "WindowHighLow".into(), start_hhmm: 400, end_hhmm: 930 }),
        spec("RccRthCloseLine", "RCC Cierre Regular 16:00", "Guarda y dibuja horizontalmente el precio exacto de cierre a las 16:00.", Category::Sessions, true, &["rth", "cierre", "nivel"], Formula::SessionWindow { window_mode: "AnchorTime".into(), start_hhmm: 1600, end_hhmm: 1605 }),
        spec("RccOvernightHighLow", "RCC Máximo/Mínimo Globex", "Dibuja el máximo y mínimo de la sesión nocturna Globex (18:00–09:30).", Category::Sessions, true, &["globex", "overnight", "niveles"], Formula::SessionWindow { window_mode: "OvernightHL".into(), start_hhmm: 1800, end_hhmm: 930 }),
        spec("RccSessionBarCount", "RCC Contador Barras Sesión", "Grafica el número de barra dentro de la sesión actual para sincronizar ciclos.", Category::Sessions, false, &["contador", "barras", "sesion"], Formula::SessionWindow { window_mode: "BarCounter".into(), start_hhmm: 0, end_hhmm: 2359 }),
        spec("RccTimeSinceHighLow", "RCC Barras desde HOD/LOD", "Muestra cuántas barras pasaron desde el máximo y desde el mínimo de la sesión.", Category::Sessions, false, &["hod", "lod", "tiempo"], Formula::SessionWindow { window_mode: "BarsSinceHL".into(), start_hhmm: 0, end_hhmm: 2359 }),
        spec("RccEndOfDayAlert", "RCC Aviso Fin de Sesión", "Resalta los últimos 15 minutos antes del cierre (15:45–16:00) para evitar overnight.", Category::Sessions, true, &["cierre", "alerta", "disciplina"], Formula::SessionWindow { window_mode: "Caution".into(), start_hhmm: 1545, end_hhmm: 1600 }),
        spec("RccRolloverWindow", "RCC Ventana Settlement", "Marca el bloque de liquidación y rollover diario de futuros (16:50–17:05).", Category::Sessions, true, &["settlement", "rollover", "futuros"], Formula::SessionWindow { window_mode: "Caution".into(), start_hhmm: 1650, end_hhmm: 1705 }),
        spec("RccWeeklyOpen", "RCC Apertura Semanal", "Dibuja una línea horizontal en el precio de apertura del primer día de la semana.", Category::Sessions, true, &["semanal", "apertura", "ancla"], Formula::SessionWindow { window_mode: "WeeklyOpen".into(), start_hhmm: 0, end_hhmm: 2359 }),
        spec("RccMonthlyOpen", "RCC Apertura Mensual", "Traza la línea de apertura del mes en curso para sesgo macro inmediato.", Category::Sessions, true, &["mensual", "apertura", "macro"], Formula::SessionWindow { window_mode: "MonthlyOpen".into(), start_hhmm: 0, end_hhmm: 2359 }),
        spec("RccFirstHourMid", "RCC Punto Medio 1ª Hora", "Dibuja el equilibrio exacto de la primera hora regular (09:30–10:30).", Category::Sessions, true, &["primera-hora", "equilibrio", "ib"], Formula::SessionWindow { window_mode: "WindowMid".into(), start_hhmm: 930, end_hhmm: 1030 }),
        spec("RccSessionElapsed", "RCC Progreso Sesión %", "Muestra el avance porcentual de la sesión regular (09:30 a 16:00).", Category::Sessions, false, &["progreso", "tiempo", "sesion"], Formula::SessionWindow { window_mode: "SessionProgress".into(), start_hhmm: 930, end_hhmm: 1600 }),
    ]);

    // =========================================================================
    // 9. ESTADÍSTICA Y CUANTITATIVO (20)
    // =========================================================================
    items.extend([
        spec("RccZScorePrice", "RCC Z-Score del Precio", "Desviaciones estándar del cierre respecto a su media de 20 barras (±2σ para reversión).", Category::Quant, false, &["zscore", "estadistica", "reversion"], Formula::QuantStat { stat_mode: "ZScorePrice".into(), period: 20, mult: 2.0 }),
        spec("RccZScoreVolume", "RCC Z-Score del Volumen", "Detecta anomalías estadísticas de volumen por encima de +2σ sobre su media móvil.", Category::Quant, false, &["zscore", "volumen", "anomalia"], Formula::QuantStat { stat_mode: "ZScoreVolume".into(), period: 20, mult: 2.0 }),
        spec("RccLinearSlope", "RCC Pendiente OLS", "Pendiente de regresión lineal por mínimos cuadrados en ventana móvil de 20 barras.", Category::Quant, false, &["ols", "pendiente", "regresion"], Formula::QuantStat { stat_mode: "OlsSlope".into(), period: 20, mult: 1.0 }),
        spec("RccRSquaredTrend", "RCC R² Calidad Tendencia", "Coeficiente de determinación R² (0 a 1) que mide qué tan lineal y limpia es la tendencia.", Category::Quant, false, &["r2", "regresion", "calidad"], Formula::QuantStat { stat_mode: "RSquared".into(), period: 20, mult: 0.7 }),
        spec("RccPercentileRank", "RCC Rango Percentil", "Posición porcentual (0–100) del cierre actual dentro de las últimas 50 barras.", Category::Quant, false, &["percentil", "rango", "estadistica"], Formula::QuantStat { stat_mode: "PercentileRank".into(), period: 50, mult: 1.0 }),
        spec("RccSkewnessRolling", "RCC Asimetría (Skewness)", "Mide el sesgo asimétrico de los retornos recientes para detectar colas direccionales.", Category::Quant, false, &["skewness", "colas", "retornos"], Formula::QuantStat { stat_mode: "Skewness".into(), period: 30, mult: 1.0 }),
        spec("RccKurtosisRolling", "RCC Curtosis de Retornos", "Mide el exceso de colas pesadas (riesgo de saltos extremos) en ventana móvil.", Category::Quant, false, &["curtosis", "colas", "riesgo"], Formula::QuantStat { stat_mode: "Kurtosis".into(), period: 30, mult: 1.0 }),
        spec("RccSharpeRolling", "RCC Sharpe Móvil", "Relación retorno medio sobre volatilidad de las últimas 30 barras.", Category::Quant, false, &["sharpe", "calidad", "cuant"], Formula::QuantStat { stat_mode: "Sharpe".into(), period: 30, mult: 1.0 }),
        spec("RccSortinoRolling", "RCC Sortino Móvil", "Relación retorno medio frente a volatilidad bajista únicamente.", Category::Quant, false, &["sortino", "riesgo", "cuant"], Formula::QuantStat { stat_mode: "Sortino".into(), period: 30, mult: 1.0 }),
        spec("RccHurstProxy", "RCC Exponente Hurst Proxy", "Estima persistencia (>0.5 tendencia) vs antipersistencia (<0.5 reversión a la media).", Category::Quant, false, &["hurst", "regimen", "fractal"], Formula::QuantStat { stat_mode: "Hurst".into(), period: 32, mult: 0.5 }),
        spec("RccAutocorrLag1", "RCC Autocorrelación Lag-1", "Correlación de retornos consecutivos: positiva favorece momentum, negativa reversión.", Category::Quant, false, &["autocorrelacion", "retornos", "regimen"], Formula::QuantStat { stat_mode: "Autocorr".into(), period: 30, mult: 0.0 }),
        spec("RccEfficiencyRatio", "RCC Efficiency Ratio", "Ratio de eficiencia de Kaufman (0 a 1): desplazamiento neto dividido entre recorrido total.", Category::Quant, false, &["eficiencia", "kaufman", "ruido"], Formula::QuantStat { stat_mode: "EfficiencyRatio".into(), period: 14, mult: 0.35 }),
        spec("RccVarianceRatio", "RCC Ratio de Varianza", "Compara varianza de retornos de 4 barras contra 4× varianza de 1 barra (test random walk).", Category::Quant, false, &["varianza", "randomwalk", "cuant"], Formula::QuantStat { stat_mode: "VarianceRatio".into(), period: 40, mult: 1.0 }),
        spec("RccMedianFilter", "RCC Filtro de Mediana", "Mediana móvil de 15 barras inmune a mechas atípicas y picos de noticias.", Category::Quant, true, &["mediana", "robusto", "filtro"], Formula::QuantStat { stat_mode: "MedianFilter".into(), period: 15, mult: 1.0 }),
        spec("RccMadBands", "RCC Bandas Mediana ± MAD", "Bandas robustas construidas con Mediana ± 2.5× Desviación Absoluta Mediana (MAD).", Category::Quant, true, &["mad", "mediana", "bandas"], Formula::QuantStat { stat_mode: "MadBands".into(), period: 21, mult: 2.5 }),
        spec("RccLogReturn", "RCC Retorno Logarítmico", "Retorno logarítmico barra a barra expresado en puntos porcentuales (×100).", Category::Quant, false, &["logreturn", "retornos", "cuant"], Formula::QuantStat { stat_mode: "LogReturn".into(), period: 1, mult: 100.0 }),
        spec("RccDrawdownDuration", "RCC Duración sin Máximo", "Cuenta barras transcurridas desde el último máximo de N barras para medir estancamiento.", Category::Quant, false, &["duracion", "drawdown", "barras"], Formula::QuantStat { stat_mode: "BarsSinceHigh".into(), period: 50, mult: 1.0 }),
        spec("RccTailRatio", "RCC Ratio de Colas", "Compara magnitud de las mayores ganancias frente a las mayores caídas en la ventana.", Category::Quant, false, &["colas", "asimetria", "cuant"], Formula::QuantStat { stat_mode: "TailRatio".into(), period: 40, mult: 1.0 }),
        spec("RccMeanReversionBand", "RCC Bandas Reversión ±2σ", "Canal de media móvil con umbrales exactos de entrada y salida por Z-Score.", Category::Quant, true, &["reversion", "bandas", "zscore"], Formula::QuantStat { stat_mode: "MeanRevBand".into(), period: 20, mult: 2.0 }),
        spec("RccEntropyProxy", "RCC Entropía Direccional", "Mide el porcentaje de cambios de signo barra a barra para detectar mercados erráticos.", Category::Quant, false, &["entropia", "chop", "ruido"], Formula::QuantStat { stat_mode: "SignEntropy".into(), period: 20, mult: 0.5 }),
    ]);

    // =========================================================================
    // 10. MULTI-MERCADO Y FUTUROS/FOREX (20)
    // =========================================================================
    items.extend([
        spec("RccSpreadMonitor", "RCC Monitor de Spread", "Muestra en vivo el spread Bid-Ask en ticks y en dólares por contrato (ideal Forex/Futuros).", Category::MultiMarket, true, &["spread", "forex", "futuros"], Formula::MultiMarketTool { tool_mode: "SpreadHud".into(), period: 1, mult: 1.0 }),
        spec("RccAtrTicks", "RCC ATR en Ticks", "Convierte el ATR(14) directamente a ticks enteros del instrumento para colocar stops.", Category::MultiMarket, false, &["atr", "ticks", "stops"], Formula::MultiMarketTool { tool_mode: "AtrTicks".into(), period: 14, mult: 1.0 }),
        spec("RccPipCounter", "RCC Contador de Pips", "Muestra el rango actual y promedio en pips/ticks adaptado al tamaño mínimo de precio.", Category::MultiMarket, true, &["pips", "forex", "rango"], Formula::MultiMarketTool { tool_mode: "PipCounter".into(), period: 14, mult: 10.0 }),
        spec("RccAdrExhaustion", "RCC Agotamiento ADR", "Proyecta sobre el gráfico los límites diarios de agotamiento basados en ADR 10.", Category::MultiMarket, true, &["adr", "limites", "forex"], Formula::MultiMarketTool { tool_mode: "AdrBands".into(), period: 10, mult: 1.0 }),
        spec("RccPointValueHud", "RCC Ficha Puntos y Ticks", "Muestra valor del punto, ticks por punto y costo por 10 ticks en la esquina del gráfico.", Category::MultiMarket, true, &["pointvalue", "futuros", "hud"], Formula::MultiMarketTool { tool_mode: "PointHud".into(), period: 10, mult: 1.0 }),
        spec("RccContractCompare", "RCC Equivalencia Mini/Micro", "Convierte una posición Mini a su equivalente en Micro contratos (1:10) con riesgo igualado.", Category::MultiMarket, true, &["micro", "mini", "futuros"], Formula::MultiMarketTool { tool_mode: "MiniMicro".into(), period: 1, mult: 10.0 }),
        spec("RccSessionIndex", "RCC Índice Base 100 Sesión", "Normaliza el rendimiento desde la apertura de sesión en base 100 para comparar activos.", Category::MultiMarket, false, &["indice", "rendimiento", "sesion"], Formula::MultiMarketTool { tool_mode: "Base100".into(), period: 1, mult: 100.0 }),
        spec("RccOvernightGapPct", "RCC Gap en % de ATR", "Expresa el hueco de apertura nocturno como fracción del ATR diario para medir si es cerrable.", Category::MultiMarket, false, &["gap", "atr", "futuros"], Formula::MultiMarketTool { tool_mode: "GapAtr".into(), period: 14, mult: 1.0 }),
        spec("RccBreakoutQuality", "RCC Calidad de Ruptura", "Combina posición del cierre en la barra (CLV) con volumen relativo para puntuar rupturas.", Category::MultiMarket, false, &["ruptura", "calidad", "rvol"], Formula::MultiMarketTool { tool_mode: "BreakoutScore".into(), period: 20, mult: 1.0 }),
        spec("RccTrendAlignment", "RCC Alineación 4 EMAs", "Puntúa de -4 a +4 la alineación simultánea de EMA 9, 21, 50 y 200.", Category::MultiMarket, false, &["emas", "alineacion", "multitrend"], Formula::MultiMarketTool { tool_mode: "EmaAlign4".into(), period: 200, mult: 1.0 }),
        spec("RccPullbackZone", "RCC Zona Pullback EMA 20", "Dibuja la zona institucional EMA 20 ± 0.5 ATR para entradas en retrocesos ordenados.", Category::MultiMarket, true, &["pullback", "ema20", "zona"], Formula::MultiMarketTool { tool_mode: "PullbackZone".into(), period: 20, mult: 0.5 }),
        spec("RccValueAreaProxy", "RCC Área de Valor ±0.68σ", "Aproxima el Value Area intradía alrededor del VWAP con 68% de distribución de sesión.", Category::MultiMarket, true, &["valuearea", "vwap", "perfil"], Formula::MultiMarketTool { tool_mode: "ValueArea".into(), period: 1, mult: 0.68 }),
        spec("RccVwapCrossCounter", "RCC Contador Cruces VWAP", "Cuenta cruces del VWAP en la sesión: muchos cruces advierten día lateral (chop).", Category::MultiMarket, false, &["vwap", "chop", "lateral"], Formula::MultiMarketTool { tool_mode: "VwapCrosses".into(), period: 1, mult: 1.0 }),
        spec("RccChopIndex", "RCC Choppiness Index", "Índice de 0 a 100: sobre 61.8 marca consolidación lateral, bajo 38.2 marca tendencia fuerte.", Category::MultiMarket, false, &["chop", "tendencia", "lateral"], Formula::MultiMarketTool { tool_mode: "Choppiness".into(), period: 14, mult: 1.0 }),
        spec("RccAdxFilter", "RCC Semáforo Tendencia/Rango", "Etiqueta visual limpia en pantalla indicando TENDENCIA o RANGO según ADX y Choppiness.", Category::MultiMarket, true, &["semaforo", "adx", "filtro"], Formula::MultiMarketTool { tool_mode: "RegimeBadge".into(), period: 14, mult: 25.0 }),
        spec("RccVolatilityStop", "RCC Stop Adaptativo Volatilidad", "Línea de parada adaptativa que sigue al precio a distancia de 2.5× ATR sin retroceder.", Category::MultiMarket, true, &["volstop", "trailing", "atr"], Formula::MultiMarketTool { tool_mode: "VolStop".into(), period: 14, mult: 2.5 }),
        spec("RccMomentumRegime", "RCC Cuadrante Tendencia×Momento", "Clasifica el mercado en 4 estados: Impulso (+2), Pausa (+1), Rebote (-1) o Caída (-2).", Category::MultiMarket, false, &["regimen", "cuadrante", "momento"], Formula::MultiMarketTool { tool_mode: "Quadrant".into(), period: 20, mult: 1.0 }),
        spec("RccSupportResistBands", "RCC Zonas Dinámicas S/R", "Traza zonas recientes de soporte y resistencia combinando extremos de 20 y 50 barras.", Category::MultiMarket, true, &["soporte", "resistencia", "zonas"], Formula::MultiMarketTool { tool_mode: "SrBands".into(), period: 20, mult: 50.0 }),
        spec("RccTradeReadiness", "RCC Checklist Pre-Entrada", "Panel compacto que evalúa tendencia, volatilidad activa y alineación EMA antes de entrar.", Category::MultiMarket, true, &["checklist", "disciplina", "panel"], Formula::MultiMarketTool { tool_mode: "ReadinessHud".into(), period: 20, mult: 1.0 }),
        spec("RccMultiLevelPivot", "RCC Brújula Apertura + VWAP", "Resumen visual en vivo de la posición del precio frente a Apertura, VWAP y EMA 20.", Category::MultiMarket, true, &["brujula", "vwap", "apertura"], Formula::MultiMarketTool { tool_mode: "CompassHud".into(), period: 20, mult: 1.0 }),
    ]);

    items
}
