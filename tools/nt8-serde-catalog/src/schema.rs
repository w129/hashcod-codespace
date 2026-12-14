use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Category {
    Trend,
    Momentum,
    Volatility,
    Volume,
    Structure,
    PriceAction,
    Risk,
    Sessions,
    Quant,
    MultiMarket,
}

impl Category {
    pub fn key(self) -> &'static str {
        match self {
            Category::Trend => "trend",
            Category::Momentum => "momentum",
            Category::Volatility => "volatility",
            Category::Volume => "volume",
            Category::Structure => "structure",
            Category::PriceAction => "price_action",
            Category::Risk => "risk",
            Category::Sessions => "sessions",
            Category::Quant => "quant",
            Category::MultiMarket => "multi_market",
        }
    }

    pub fn label_es(self) -> &'static str {
        match self {
            Category::Trend => "Tendencia",
            Category::Momentum => "Momento",
            Category::Volatility => "Volatilidad",
            Category::Volume => "Volumen",
            Category::Structure => "Estructura",
            Category::PriceAction => "Velas",
            Category::Risk => "Riesgo",
            Category::Sessions => "Sesiones",
            Category::Quant => "Estadística",
            Category::MultiMarket => "Multi-Mercado",
        }
    }

    pub fn all() -> &'static [Category] {
        &[
            Category::Trend,
            Category::Momentum,
            Category::Volatility,
            Category::Volume,
            Category::Structure,
            Category::PriceAction,
            Category::Risk,
            Category::Sessions,
            Category::Quant,
            Category::MultiMarket,
        ]
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Formula {
    // 1. Trend (20)
    TripleEma { fast: u32, mid: u32, slow: u32 },
    VwapBands { std_mult1: f64, std_mult2: f64 },
    SuperTrend { atr_period: u32, mult: f64 },
    HullSlope { period: u32 },
    KamaTrend { er_period: u32, fast: u32, slow: u32 },
    DualMaCross { ma_type: String, fast: u32, slow: u32 },
    SingleMaSlope { ma_type: String, period: u32 },
    LinRegChannel { period: u32, std_mult: f64 },
    Ichimoku { tenkan: u32, kijun: u32, senkou_b: u32 },
    Alligator { jaw: u32, teeth: u32, lips: u32 },
    ParabolicSar { accel: f64, accel_max: f64, accel_step: f64 },
    AdxDirectional { period: u32, trend_level: u32 },
    McGinleyDynamic { period: u32 },
    AlmaTrend { period: u32, offset: f64, sigma: f64 },
    ZeroLagEma { period: u32 },
    SmmaRibbon { fast: u32, slow: u32 },
    GuppySpread { fast: u32, slow: u32 },
    TrendScore { lookback: u32 },
    MaAngle { period: u32, lookback: u32 },
    WmaCloud { fast: u32, slow: u32 },

    // 2. Momentum (20)
    RsiZones { period: u32, ob: f64, os: f64 },
    StochRsi { rsi_period: u32, stoch_period: u32, smooth_k: u32 },
    MacdHistogram { fast: u32, slow: u32, signal: u32 },
    CciLevels { period: u32, band: f64 },
    WilliamsR { period: u32 },
    MfiFlow { period: u32 },
    RocImpulse { period: u32 },
    MomentumShift { period: u32 },
    TrixSignal { period: u32, signal: u32 },
    AwesomeOsc { fast: u32, slow: u32 },
    UltimateOsc { p1: u32, p2: u32, p3: u32 },
    FisherTransform { period: u32 },
    StochFast { k_period: u32, d_period: u32 },
    StochSlow { k_period: u32, d_period: u32, smooth: u32 },
    DetrendedPriceOsc { period: u32 },
    ChandeMomentum { period: u32 },
    PpoSpread { fast: u32, slow: u32, signal: u32 },
    RelativeVigor { period: u32 },
    ElderRay { period: u32 },
    BalanceOfPower { smooth: u32 },

    // 3. Volatility (20)
    AtrRatio { fast: u32, slow: u32 },
    BollingerWidth { period: u32, mult: f64 },
    KeltnerChannels { period: u32, mult: f64 },
    DonchianBreakout { period: u32 },
    TtmSqueeze { period: u32, bb_mult: f64, kc_mult: f64 },
    NatrPercent { period: u32 },
    StdDevChannel { period: u32, mult: f64 },
    ChaikinVolatility { ema_period: u32, roc_period: u32 },
    TrueRangeSpike { period: u32, mult: f64 },
    UlcerIndex { period: u32 },
    HistoricalVol { period: u32 },
    MassIndex { ema_period: u32, sum_period: u32 },
    RangeExpansion { period: u32, mult: f64 },
    InsideBarCompression { min_bars: u32 },
    NarrowRange { lookback: u32 },
    ChandelierStop { period: u32, mult: f64, is_long: bool },
    VolRegime { fast: u32, slow: u32 },
    PercentEnvelope { period: u32, pct: f64 },

    // 4. Volume (20)
    RelativeVolume { period: u32, spike_mult: f64 },
    ObvSignal { signal_period: u32 },
    VwapAtrDistance { atr_period: u32 },
    ChaikinMoneyFlow { period: u32 },
    AccumDistSignal { signal_period: u32 },
    VolumeSpike { period: u32, mult: f64 },
    ForceIndex { period: u32 },
    EaseOfMovement { period: u32 },
    KlingerVolume { fast: u32, slow: u32, signal: u32 },
    VolumeOsc { fast: u32, slow: u32 },
    VolumePriceTrend { signal_period: u32 },
    NegativeVolumeIndex { signal_period: u32 },
    PositiveVolumeIndex { signal_period: u32 },
    BarDeltaProxy { smooth: u32 },
    CumDeltaProxy {},
    VwapSlope { lookback: u32 },
    VwmaTrend { period: u32 },
    ClimaxVolume { period: u32, vol_mult: f64, range_mult: f64 },
    DryUpVolume { period: u32, low_mult: f64 },
    UpDownVolumeRatio { period: u32 },

    // 5. Structure & Levels (20)
    OpeningRange { minutes: u32, show_ext: bool },
    FloorPivots { mode: String },
    WeeklyLevels {},
    SessionRange { start_hhmm: u32, end_hhmm: u32, label: String },
    IntradayMidpoint {},
    SwingHighLow { strength: u32 },
    BreakOfStructure { strength: u32 },
    RoundNumbers { step_points: f64 },
    OvernightGap {},
    PriorDayMidpoint {},
    DayRangeAdrPct { adr_days: u32 },
    QuarterLevels {},
    PremiumDiscount { lookback: u32 },

    // 6. Price Action & Candles (20)
    PinBarDetector { wick_ratio: f64 },
    EngulfingDetector { min_body_pct: f64 },
    InsideBarDetector {},
    OutsideBarDetector {},
    DojiScanner { max_body_pct: f64 },
    ThreeBarPlay { atr_period: u32 },
    FairValueGap { min_ticks: u32 },
    OrderBlockDetector { atr_period: u32, impulse_mult: f64 },
    BodyRatioMeter { smooth: u32 },
    WickRejectionMeter { period: u32 },
    HeikinAshiSmooth { period: u32 },
    MarubozuDetector { min_body_pct: f64 },
    StarReversalDetector { max_mid_body_pct: f64 },
    TweezerDetector { tolerance_ticks: u32 },
    ConsecutiveBarsCounter {},
    BreakoutBarDetector { lookback: u32 },
    PullbackDepth { lookback: u32 },
    ImpulseWaveDetector { atr_period: u32, mult: f64 },
    LiquiditySweep { lookback: u32 },
    MicroDoubleDetector { lookback: u32, tolerance_ticks: u32 },

    // 7. Risk & Position HUDs (20)
    RiskHud { hud_mode: String, param_a: f64, param_b: f64, param_c: f64 },

    // 8. Sessions & Time (20)
    SessionWindow { window_mode: String, start_hhmm: u32, end_hhmm: u32 },

    // 9. Quantitative & Statistics (20)
    QuantStat { stat_mode: String, period: u32, mult: f64 },

    // 10. Multi-Market / Futures & Forex (20)
    MultiMarketTool { tool_mode: String, period: u32, mult: f64 },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IndicatorSpec {
    pub class_name: String,
    pub display_name: String,
    pub about: String,
    pub category: Category,
    pub is_overlay: bool,
    pub tags: Vec<String>,
    pub formula: Formula,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogEntry {
    pub file: String,
    pub class_name: String,
    pub name: String,
    pub about: String,
    pub category: String,
    pub category_label: String,
    pub featured: bool,
    pub is_overlay: bool,
    pub tags: Vec<String>,
    pub lines: usize,
    pub bytes: usize,
    pub size_label: String,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CategorySummary {
    pub key: String,
    pub label: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogManifest {
    pub schema_version: u32,
    pub generator: String,
    pub serde_repo: String,
    pub total_scripts: usize,
    pub library_scripts: usize,
    pub categories: Vec<CategorySummary>,
    pub scripts: Vec<CatalogEntry>,
}

/// Pure-Rust SHA-256 (FIPS 180-4) to avoid extra crate dependencies.
pub fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];

    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];

    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut msg = data.to_vec();
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in msg.chunks_exact(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut out = String::with_capacity(64);
    for word in h {
        out.push_str(&format!("{:08x}", word));
    }
    out
}

pub fn format_size(bytes: usize) -> String {
    if bytes >= 1024 {
        format!("{:.1} KB", (bytes as f64) / 1024.0)
    } else {
        format!("{} B", bytes)
    }
}
