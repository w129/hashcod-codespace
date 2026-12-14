use crate::codegen::{double_prop, escape_cs, int_prop, set_params, GeneratedParts};
use crate::schema::IndicatorSpec;

pub fn emit_risk_hud(spec: &IndicatorSpec, mode: &str, a: f64, b: f64, c: f64) -> GeneratedParts {
    let mut p = GeneratedParts::empty();
    let tag = escape_cs(&spec.class_name);

    match mode {
        "Drawdown" => {
            p.defaults = format!(
                "\t\t\t\tLookback = {};\n\t\t\t\tAddPlot(new Stroke(Brushes.Crimson, 2), PlotStyle.Line, \"Drawdown%\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Maximo\");\n",
                a as u32
            );
            p.on_bar_update = "\t\t\tif (CurrentBar < Lookback) return;\n\t\t\tdouble peak = MAX(High, Lookback)[0];\n\t\t\tValues[0][0] = peak > 1e-9 ? ((Close[0] - peak) / peak) * 100.0 : 0.0;\n".into();
            p.properties = int_prop("Lookback", "Ventana pico", 5, 1);
            set_params(&mut p, &[("int", "Lookback", "lookback")]);
            return p;
        }
        "RMultiples" => {
            p.fields = "\t\tprivate double anchor;\n".into();
            p.defaults = format!(
                "\t\t\t\tStopPoints = {a};\n\t\t\t\tAddPlot(Brushes.Black, \"Ancla\");\n\t\t\t\tAddPlot(Brushes.ForestGreen, \"+1R\");\n\t\t\t\tAddPlot(Brushes.Teal, \"+2R\");\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"+3R\");\n\t\t\t\tAddPlot(Brushes.Crimson, \"-1R\");\n"
            );
            p.on_bar_update = "\t\t\tif (Bars.IsFirstBarOfSession || CurrentBar == 0) anchor = Open[0];\n\t\t\tValues[0][0] = anchor;\n\t\t\tValues[1][0] = anchor + StopPoints;\n\t\t\tValues[2][0] = anchor + StopPoints * 2.0;\n\t\t\tValues[3][0] = anchor + StopPoints * 3.0;\n\t\t\tValues[4][0] = anchor - StopPoints;\n".into();
            p.properties = double_prop("StopPoints", "Stop en puntos", "0.25", 1);
            set_params(&mut p, &[("double", "StopPoints", "stopPoints")]);
            return p;
        }
        _ => {}
    }

    p.defaults = format!("\t\t\t\tParamA = {a};\n\t\t\t\tParamB = {b};\n\t\t\t\tParamC = {c};\n");
    p.properties = format!(
        "{}{}{}",
        double_prop("ParamA", "Parametro principal", "0.01", 1),
        double_prop("ParamB", "Parametro secundario", "0", 2),
        double_prop("ParamC", "Parametro auxiliar", "0", 3)
    );
    set_params(&mut p, &[("double", "ParamA", "paramA"), ("double", "ParamB", "paramB"), ("double", "ParamC", "paramC")]);

    let body = match mode {
        "RiskReward" => format!(
            "\t\t\tdouble pv = Instrument.MasterInstrument.PointValue;\n\t\t\tdouble risk = ParamA * pv * Math.Max(1.0, ParamC);\n\t\t\tdouble reward = ParamB * pv * Math.Max(1.0, ParamC);\n\t\t\tdouble rr = risk > 0 ? reward / risk : 0;\n\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"R:R 1:{{0:0.00}} | Riesgo ${{1:0.00}} | Objetivo ${{2:0.00}}\", rr, risk, reward);\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
        ),
        "DailyGuard" => format!(
            "\t\t\tif (CurrentBar < (int)Math.Max(2, ParamB)) return;\n\t\t\tdouble pv = Instrument.MasterInstrument.PointValue;\n\t\t\tdouble stopPts = ATR((int)Math.Max(2, ParamB))[0] * Math.Max(0.25, ParamC);\n\t\t\tdouble risk1 = stopPts * pv;\n\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"Limite ${{0:0}} | Stop ATR {{1:0.00}} pts (${{2:0.00}}/ct)\", ParamA, stopPts, risk1);\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
        ),
        "MaxLossBudget" => format!(
            "\t\t\tdouble pv = Instrument.MasterInstrument.PointValue;\n\t\t\tdouble costPerTrade = Math.Max(1.0, ParamB * pv * Math.Max(1.0, ParamC));\n\t\t\tint trades = (int)Math.Floor(ParamA / costPerTrade);\n\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"Limite ${{0:0}} | Riesgo/op ${{1:0.00}} | Cupo: {{2}} stops\", ParamA, costPerTrade, trades);\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
        ),
        "AtrStopDollars" => format!(
            "\t\t\tif (CurrentBar < (int)Math.Max(2, ParamA)) return;\n\t\t\tdouble atr = ATR((int)Math.Max(2, ParamA))[0] * Math.Max(0.25, ParamB);\n\t\t\tdouble ticks = atr / Math.Max(1e-9, TickSize);\n\t\t\tdouble dollars = atr * Instrument.MasterInstrument.PointValue;\n\t\t\tint cts = dollars > 0 ? (int)Math.Floor(ParamC / dollars) : 0;\n\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"Stop ATR: {{0:0}} ticks (${{1:0.00}}/ct) | Caben {{2}} cts en ${{3:0}}\", ticks, dollars, cts, ParamC);\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
        ),
        "InstrumentInfo" => format!(
            "\t\t\tdouble pv = Instrument.MasterInstrument.PointValue;\n\t\t\tdouble tv = TickSize * pv;\n\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"{{0}} | Tick {{1}} (${{2:0.00}}) | Punto ${{3:0.00}}\", Instrument.MasterInstrument.Name, TickSize, tv, pv);\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
        ),
        "BreakevenFee" => format!(
            "\t\t\tdouble tv = Math.Max(1e-9, TickSize * Instrument.MasterInstrument.PointValue);\n\t\t\tdouble totalFee = ParamA * Math.Max(1.0, ParamB);\n\t\t\tint ticks = (int)Math.Ceiling(totalFee / (tv * Math.Max(1.0, ParamB)));\n\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"Comision ${{0:0.00}} | Break Even: +{{1}} ticks sobre entrada\", totalFee, ticks);\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
        ),
        "PositionHeat" => format!(
            "\t\t\tdouble pv = Instrument.MasterInstrument.PointValue;\n\t\t\tdouble risk = Math.Max(1.0, ParamB) * ParamC * pv;\n\t\t\tdouble pct = ParamA > 0 ? (risk / ParamA) * 100.0 : 0;\n\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"Calor posicion: {{0:0.00}}% (${{1:0.00}} sobre ${{2:0}})\", pct, risk, ParamA);\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
        ),
        "Kelly" => format!(
            "\t\t\tdouble w = Math.Min(0.99, Math.Max(0.01, ParamA / 100.0));\n\t\t\tdouble r = Math.Max(0.1, ParamB);\n\t\t\tdouble kelly = Math.Max(0.0, w - ((1.0 - w) / r)) * 100.0;\n\t\t\tdouble frac = kelly * Math.Max(0.1, ParamC);\n\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"Kelly pleno: {{0:0.00}}% | Fraccional: {{1:0.00}}%\", kelly, frac);\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
        ),
        "FractionalTable" => format!(
            "\t\t\tdouble risk1 = Math.Max(1e-6, ParamB * Instrument.MasterInstrument.PointValue);\n\t\t\tint c25 = (int)Math.Floor((ParamA * 0.0025) / risk1);\n\t\t\tint c50 = (int)Math.Floor((ParamA * 0.0050) / risk1);\n\t\t\tint c100 = (int)Math.Floor((ParamA * 0.0100) / risk1);\n\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"0.25%: {{0}} cts | 0.50%: {{1}} cts | 1.00%: {{2}} cts\", c25, c50, c100);\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
        ),
        "MarginCap" => format!(
            "\t\t\tdouble usable = ParamA * Math.Min(1.0, Math.Max(0.1, ParamC));\n\t\t\tint maxC = ParamB > 0 ? (int)Math.Floor(usable / ParamB) : 0;\n\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"Margen util ${{0:0}} | Max seguro: {{1}} contratos\", usable, maxC);\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
        ),
        "VolSizing" => format!(
            "\t\t\tif (CurrentBar < (int)Math.Max(2, ParamB)) return;\n\t\t\tdouble atrPts = ATR((int)Math.Max(2, ParamB))[0] * Math.Max(0.25, ParamC);\n\t\t\tdouble risk1 = Math.Max(1e-6, atrPts * Instrument.MasterInstrument.PointValue);\n\t\t\tint cts = (int)Math.Floor(ParamA / risk1);\n\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"Sizing Vol: {{0}} cts | ATR stop {{1:0.00}} pts (${{2:0.00}})\", cts, atrPts, risk1);\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
        ),
        "MinWinRate" => format!(
            "\t\t\tdouble rr = Math.Max(0.1, ParamA);\n\t\t\tdouble wr = (1.0 / (1.0 + rr)) * 100.0;\n\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"Para R:R 1:{{0:0.00}} necesitas Win Rate > {{1:0.0}}%\", rr, wr);\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
        ),
        "Expectancy" => format!(
            "\t\t\tdouble w = Math.Min(1.0, Math.Max(0.0, ParamA / 100.0));\n\t\t\tdouble expR = (w * ParamB) - (1.0 - w);\n\t\t\tdouble expUsd = expR * ParamC;\n\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"Esperanza: {{0:+0.00;-0.00}}R (${{1:+0.00;-0.00}}/op)\", expR, expUsd);\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
        ),
        "TrailingGuide" => format!(
            "\t\t\tif (CurrentBar < (int)Math.Max(2, ParamA)) return;\n\t\t\tdouble dist = ATR((int)Math.Max(2, ParamA))[0] * Math.Max(0.25, ParamB);\n\t\t\tdouble ticks = dist / Math.Max(1e-9, TickSize);\n\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"Trailing sugerido: {{0:0.00}} pts ({{1:0}} ticks)\", dist, ticks);\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
        ),
        "LossStreak" => format!(
            "\t\t\tdouble r = Math.Min(50.0, Math.Max(0.05, ParamB)) / 100.0;\n\t\t\tdouble d3 = (1.0 - Math.Pow(1.0 - r, 3)) * 100.0;\n\t\t\tdouble d5 = (1.0 - Math.Pow(1.0 - r, 5)) * 100.0;\n\t\t\tdouble d8 = (1.0 - Math.Pow(1.0 - r, 8)) * 100.0;\n\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"Racha negativa | 3L: -{{0:0.00}}% | 5L: -{{1:0.00}}% | 8L: -{{2:0.00}}%\", d3, d5, d8);\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
        ),
        "ProfitLock" => format!(
            "\t\t\tdouble lockUsd = ParamA * (Math.Min(95.0, Math.Max(10.0, ParamB)) / 100.0);\n\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"Meta dia ${{0:0}} | Piso protegido ${{1:0}} ({{2:0}}%)\", ParamA, lockUsd, ParamB);\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
        ),
        "ScaleOut" => format!(
            "\t\t\tint total = Math.Max(1, (int)Math.Round(ParamA));\n\t\t\tint t1 = Math.Max(1, total / 3);\n\t\t\tint t2 = Math.Max(0, (total - t1) / 2);\n\t\t\tint t3 = Math.Max(0, total - t1 - t2);\n\t\t\tdouble rUsd = ParamB * Instrument.MasterInstrument.PointValue;\n\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"Salidas {{0}} cts: {{1}}@1R + {{2}}@2R + {{3}}@3R (1R=${{4:0}})\", total, t1, t2, t3, rUsd);\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
        ),
        _ => format!(
            "\t\t\tint bullets = Math.Max(1, (int)Math.Round(ParamB));\n\t\t\tdouble perTrade = ParamA / bullets;\n\t\t\tdouble risk1 = Math.Max(1e-6, ParamC * Instrument.MasterInstrument.PointValue);\n\t\t\tint cts = (int)Math.Floor(perTrade / risk1);\n\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"{{0}} balas de ${{1:0}} | {{2}} cts con stop {{3:0}} pts\", bullets, perTrade, cts, ParamC);\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
        ),
    };
    p.on_bar_update = body;
    p
}

pub fn emit_session_window(spec: &IndicatorSpec, mode: &str, start_hhmm: u32, end_hhmm: u32) -> GeneratedParts {
    let mut p = GeneratedParts::empty();
    let tag = escape_cs(&spec.class_name);

    match mode {
        "BarClock" => {
            p.calculate_mode = "Calculate.OnEachTick";
            p.on_bar_update = format!(
                "\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"Barra {{0:HH:mm:ss}} | Cierre {{1}}\", Time[0], Close[0]);\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
            );
        }
        "SessionLabel" => {
            p.on_bar_update = format!(
                "\t\t\tint h = Time[0].Hour;\n\t\t\tstring ses = (h >= 8 && h < 16) ? \"NUEVA YORK\" : ((h >= 3 && h < 8) ? \"LONDRES\" : \"ASIA / GLOBEX\");\n\t\t\tDraw.TextFixed(this, \"{tag}\", \"Sesion activa: \" + ses, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
            );
        }
        "Killzones" => {
            p.fields = "\t\tprivate SolidColorBrush nyBrush;\n\t\tprivate SolidColorBrush londonBrush;\n".into();
            p.defaults = format!("\t\t\t\tStartHHMM = {start_hhmm};\n\t\t\t\tEndHHMM = {end_hhmm};\n");
            p.data_loaded = "\t\t\t\tnyBrush = new SolidColorBrush(Color.FromArgb(24, 22, 163, 74));\n\t\t\t\tnyBrush.Freeze();\n\t\t\t\tlondonBrush = new SolidColorBrush(Color.FromArgb(24, 37, 99, 235));\n\t\t\t\tlondonBrush.Freeze();\n".into();
            p.on_bar_update = "\t\t\tint hhmm = Time[0].Hour * 100 + Time[0].Minute;\n\t\t\tbool london = hhmm >= 200 && hhmm <= 500;\n\t\t\tbool ny = hhmm >= StartHHMM && hhmm <= EndHHMM;\n\t\t\tif (ny) BackBrush = nyBrush;\n\t\t\telse if (london) BackBrush = londonBrush;\n".into();
            p.properties = format!("{}{}", int_prop("StartHHMM", "Inicio NY HHMM", 0, 1), int_prop("EndHHMM", "Fin NY HHMM", 0, 2));
            set_params(&mut p, &[("int", "StartHHMM", "startHHMM"), ("int", "EndHHMM", "endHHMM")]);
        }
        "Highlight" | "Caution" => {
            let rgba = if mode == "Caution" { "28, 220, 38, 38" } else { "24, 37, 99, 235" };
            p.fields = "\t\tprivate SolidColorBrush zoneBrush;\n".into();
            p.defaults = format!("\t\t\t\tStartHHMM = {start_hhmm};\n\t\t\t\tEndHHMM = {end_hhmm};\n");
            p.data_loaded = format!("\t\t\t\tzoneBrush = new SolidColorBrush(Color.FromArgb({rgba}));\n\t\t\t\tzoneBrush.Freeze();\n");
            p.on_bar_update = "\t\t\tint hhmm = Time[0].Hour * 100 + Time[0].Minute;\n\t\t\tif (hhmm >= StartHHMM && hhmm <= EndHHMM)\n\t\t\t\tBackBrush = zoneBrush;\n".into();
            p.properties = format!("{}{}", int_prop("StartHHMM", "Inicio HHMM", 0, 1), int_prop("EndHHMM", "Fin HHMM", 0, 2));
            set_params(&mut p, &[("int", "StartHHMM", "startHHMM"), ("int", "EndHHMM", "endHHMM")]);
        }
        "DayOfWeek" => {
            p.fields = "\t\tprivate double sHigh, sLow;\n".into();
            p.on_bar_update = format!(
                "\t\t\tif (Bars.IsFirstBarOfSession || CurrentBar == 0) {{ sHigh = High[0]; sLow = Low[0]; }}\n\t\t\telse {{ if (High[0] > sHigh) sHigh = High[0]; if (Low[0] < sLow) sLow = Low[0]; }}\n\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"{{0}} | Rango hoy: {{1:0.00}} pts\", Time[0].DayOfWeek, sHigh - sLow);\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
            );
        }
        "HourlyRange" => {
            p.fields = "\t\tprivate int curHour = -1;\n\t\tprivate double hHigh, hLow;\n".into();
            p.defaults = "\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, \"HourlyRange\");\n".into();
            p.on_bar_update = "\t\t\tif (Time[0].Hour != curHour) { curHour = Time[0].Hour; hHigh = High[0]; hLow = Low[0]; }\n\t\t\telse { if (High[0] > hHigh) hHigh = High[0]; if (Low[0] < hLow) hLow = Low[0]; }\n\t\t\tValues[0][0] = hHigh - hLow;\n".into();
        }
        "WindowHighLow" | "OvernightHL" => {
            p.fields = "\t\tprivate double wH, wL;\n\t\tprivate bool inW, hasW;\n".into();
            p.defaults = format!("\t\t\t\tStartHHMM = {start_hhmm};\n\t\t\t\tEndHHMM = {end_hhmm};\n\t\t\t\tAddPlot(Brushes.ForestGreen, \"WindowHigh\");\n\t\t\t\tAddPlot(Brushes.Crimson, \"WindowLow\");\n");
            p.on_bar_update = "\t\t\tint hhmm = Time[0].Hour * 100 + Time[0].Minute;\n\t\t\tbool inside = StartHHMM < EndHHMM ? (hhmm >= StartHHMM && hhmm < EndHHMM) : (hhmm >= StartHHMM || hhmm < EndHHMM);\n\t\t\tif (inside && !inW) { wH = High[0]; wL = Low[0]; hasW = true; }\n\t\t\telse if (inside) { if (High[0] > wH) wH = High[0]; if (Low[0] < wL) wL = Low[0]; }\n\t\t\tinW = inside;\n\t\t\tif (!hasW) return;\n\t\t\tValues[0][0] = wH;\n\t\t\tValues[1][0] = wL;\n".into();
            p.properties = format!("{}{}", int_prop("StartHHMM", "Inicio HHMM", 0, 1), int_prop("EndHHMM", "Fin HHMM", 0, 2));
            set_params(&mut p, &[("int", "StartHHMM", "startHHMM"), ("int", "EndHHMM", "endHHMM")]);
        }
        "AnchorTime" => {
            p.fields = "\t\tprivate double anchorPrice;\n\t\tprivate bool hasAnchor;\n".into();
            p.defaults = format!("\t\t\t\tAnchorHHMM = {start_hhmm};\n\t\t\t\tAddPlot(Brushes.Black, \"Nivel1600\");\n");
            p.on_bar_update = "\t\t\tint hhmm = Time[0].Hour * 100 + Time[0].Minute;\n\t\t\tif (hhmm >= AnchorHHMM && hhmm <= AnchorHHMM + 5) { anchorPrice = Close[0]; hasAnchor = true; }\n\t\t\tif (hasAnchor) Values[0][0] = anchorPrice;\n".into();
            p.properties = int_prop("AnchorHHMM", "Hora ancla HHMM", 0, 1);
            set_params(&mut p, &[("int", "AnchorHHMM", "anchorHHMM")]);
        }
        "BarCounter" => {
            p.fields = "\t\tprivate int count;\n".into();
            p.defaults = "\t\t\t\tAddPlot(Brushes.RoyalBlue, \"SessionBar\");\n".into();
            p.on_bar_update = "\t\t\tif (Bars.IsFirstBarOfSession || CurrentBar == 0) count = 1;\n\t\t\telse count++;\n\t\t\tValues[0][0] = count;\n".into();
        }
        "BarsSinceHL" => {
            p.fields = "\t\tprivate double sHigh, sLow;\n\t\tprivate int barHigh, barLow;\n".into();
            p.defaults = "\t\t\t\tAddPlot(Brushes.ForestGreen, \"DesdeHOD\");\n\t\t\t\tAddPlot(Brushes.Crimson, \"DesdeLOD\");\n".into();
            p.on_bar_update = "\t\t\tif (Bars.IsFirstBarOfSession || CurrentBar == 0) { sHigh = High[0]; sLow = Low[0]; barHigh = CurrentBar; barLow = CurrentBar; }\n\t\t\telse\n\t\t\t{\n\t\t\t\tif (High[0] >= sHigh) { sHigh = High[0]; barHigh = CurrentBar; }\n\t\t\t\tif (Low[0] <= sLow) { sLow = Low[0]; barLow = CurrentBar; }\n\t\t\t}\n\t\t\tValues[0][0] = CurrentBar - barHigh;\n\t\t\tValues[1][0] = CurrentBar - barLow;\n".into();
        }
        "WeeklyOpen" => {
            p.fields = "\t\tprivate int lastWeek = -1;\n\t\tprivate double weekOpen;\n".into();
            p.defaults = "\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, \"WeeklyOpen\");\n".into();
            p.on_bar_update = "\t\t\tint wk = CultureInfo.InvariantCulture.Calendar.GetWeekOfYear(Time[0], CalendarWeekRule.FirstFourDayWeek, DayOfWeek.Monday);\n\t\t\tif (wk != lastWeek) { lastWeek = wk; weekOpen = Open[0]; }\n\t\t\tValues[0][0] = weekOpen;\n".into();
        }
        "MonthlyOpen" => {
            p.fields = "\t\tprivate int lastMonth = -1;\n\t\tprivate double monthOpen;\n".into();
            p.defaults = "\t\t\t\tAddPlot(new Stroke(Brushes.Black, 2), PlotStyle.Line, \"MonthlyOpen\");\n".into();
            p.on_bar_update = "\t\t\tif (Time[0].Month != lastMonth) { lastMonth = Time[0].Month; monthOpen = Open[0]; }\n\t\t\tValues[0][0] = monthOpen;\n".into();
        }
        "WindowMid" => {
            p.fields = "\t\tprivate double wH, wL;\n\t\tprivate bool inW, hasW;\n".into();
            p.defaults = format!("\t\t\t\tStartHHMM = {start_hhmm};\n\t\t\t\tEndHHMM = {end_hhmm};\n\t\t\t\tAddPlot(Brushes.DarkOrange, \"FirstHourMid\");\n");
            p.on_bar_update = "\t\t\tint hhmm = Time[0].Hour * 100 + Time[0].Minute;\n\t\t\tbool inside = hhmm >= StartHHMM && hhmm < EndHHMM;\n\t\t\tif (inside && !inW) { wH = High[0]; wL = Low[0]; hasW = true; }\n\t\t\telse if (inside) { if (High[0] > wH) wH = High[0]; if (Low[0] < wL) wL = Low[0]; }\n\t\t\tinW = inside;\n\t\t\tif (hasW) Values[0][0] = (wH + wL) * 0.5;\n".into();
            p.properties = format!("{}{}", int_prop("StartHHMM", "Inicio HHMM", 0, 1), int_prop("EndHHMM", "Fin HHMM", 0, 2));
            set_params(&mut p, &[("int", "StartHHMM", "startHHMM"), ("int", "EndHHMM", "endHHMM")]);
        }
        _ => {
            p.defaults = format!("\t\t\t\tStartHHMM = {start_hhmm};\n\t\t\t\tEndHHMM = {end_hhmm};\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"Progreso%\");\n\t\t\t\tAddLine(Brushes.Gray, 50, \"50%\");\n");
            p.on_bar_update = "\t\t\tint curMin = Time[0].Hour * 60 + Time[0].Minute;\n\t\t\tint startMin = (StartHHMM / 100) * 60 + (StartHHMM % 100);\n\t\t\tint endMin = (EndHHMM / 100) * 60 + (EndHHMM % 100);\n\t\t\tdouble span = Math.Max(1.0, endMin - startMin);\n\t\t\tdouble pct = Math.Min(100.0, Math.Max(0.0, ((curMin - startMin) / span) * 100.0));\n\t\t\tValues[0][0] = pct;\n".into();
            p.properties = format!("{}{}", int_prop("StartHHMM", "Inicio HHMM", 0, 1), int_prop("EndHHMM", "Fin HHMM", 0, 2));
            set_params(&mut p, &[("int", "StartHHMM", "startHHMM"), ("int", "EndHHMM", "endHHMM")]);
        }
    }
    p
}

pub fn emit_quant_stat(_spec: &IndicatorSpec, mode: &str, period: u32, mult: f64) -> GeneratedParts {
    let mut p = GeneratedParts::empty();
    p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tMultiplier = {mult};\n");
    p.properties = format!(
        "{}{}",
        int_prop("Period", "Periodo", 1, 1),
        double_prop("Multiplier", "Multiplicador / Umbral", "0", 2)
    );
    set_params(&mut p, &[("int", "Period", "period"), ("double", "Multiplier", "multiplier")]);

    match mode {
        "ZScorePrice" => {
            p.defaults.push_str(&format!("\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, \"ZScore\");\n\t\t\t\tAddLine(Brushes.Crimson, {mult}, \"+Z\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"0\");\n\t\t\t\tAddLine(Brushes.ForestGreen, -{mult}, \"-Z\");\n"));
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble sd = StdDev(Period)[0];\n\t\t\tValues[0][0] = sd > 1e-9 ? (Close[0] - SMA(Period)[0]) / sd : 0.0;\n".into();
        }
        "ZScoreVolume" => {
            p.defaults.push_str(&format!("\t\t\t\tAddPlot(new Stroke(Brushes.DarkOrange, 2), PlotStyle.Bar, \"ZVol\");\n\t\t\t\tAddLine(Brushes.Crimson, {mult}, \"+Z\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"0\");\n"));
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble sd = StdDev(Volume, Period)[0];\n\t\t\tValues[0][0] = sd > 1e-9 ? (Volume[0] - SMA(Volume, Period)[0]) / sd : 0.0;\n".into();
        }
        "OlsSlope" => {
            p.defaults.push_str("\t\t\t\tAddPlot(Brushes.RoyalBlue, \"Slope\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"0\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tValues[0][0] = LinRegSlope(Period)[0];\n".into();
        }
        "RSquared" => {
            p.defaults.push_str(&format!("\t\t\t\tAddPlot(Brushes.ForestGreen, \"R2\");\n\t\t\t\tAddLine(Brushes.Gray, {mult}, \"Limpio\");\n"));
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;\n\t\t\tfor (int i = 0; i < Period; i++)\n\t\t\t{\n\t\t\t\tdouble x = i; double y = Close[Period - 1 - i];\n\t\t\t\tsx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;\n\t\t\t}\n\t\t\tdouble num = Period * sxy - sx * sy;\n\t\t\tdouble den = Math.Sqrt(Math.Max(0.0, (Period * sxx - sx * sx) * (Period * syy - sy * sy)));\n\t\t\tdouble r = den > 1e-9 ? num / den : 0.0;\n\t\t\tValues[0][0] = r * r;\n".into();
        }
        "PercentileRank" => {
            p.defaults.push_str("\t\t\t\tAddPlot(Brushes.RoyalBlue, \"Percentil%\");\n\t\t\t\tAddLine(Brushes.Crimson, 90, \"90%\");\n\t\t\t\tAddLine(Brushes.ForestGreen, 10, \"10%\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tint below = 0;\n\t\t\tfor (int i = 1; i <= Period; i++) if (Close[i] <= Close[0]) below++;\n\t\t\tValues[0][0] = (below / (double)Period) * 100.0;\n".into();
        }
        "Skewness" | "Kurtosis" => {
            let is_kurt = mode == "Kurtosis";
            p.defaults.push_str(&format!("\t\t\t\tAddPlot(Brushes.DarkSlateBlue, \"{mode}\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"0\");\n"));
            let moment_line = if is_kurt {
                "double m4 = 0; for (int i = 0; i < Period; i++) m4 += Math.Pow((rets[i] - mean) / sd, 4); Values[0][0] = (m4 / Period) - 3.0;"
            } else {
                "double m3 = 0; for (int i = 0; i < Period; i++) m3 += Math.Pow((rets[i] - mean) / sd, 3); Values[0][0] = m3 / Period;"
            };
            p.on_bar_update = format!("\t\t\tif (CurrentBar < Period + 1) return;\n\t\t\tdouble[] rets = new double[Period];\n\t\t\tdouble mean = 0;\n\t\t\tfor (int i = 0; i < Period; i++) {{ rets[i] = Close[i + 1] > 0 ? (Close[i] - Close[i + 1]) / Close[i + 1] : 0; mean += rets[i]; }}\n\t\t\tmean /= Period;\n\t\t\tdouble var = 0; for (int i = 0; i < Period; i++) var += Math.Pow(rets[i] - mean, 2);\n\t\t\tdouble sd = Math.Sqrt(var / Period);\n\t\t\tif (sd < 1e-9) {{ Values[0][0] = 0; return; }}\n\t\t\t{moment_line}\n");
        }
        "Sharpe" | "Sortino" => {
            p.defaults.push_str(&format!("\t\t\t\tAddPlot(Brushes.RoyalBlue, \"{mode}\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"0\");\n"));
            let var_calc = if mode == "Sortino" {
                "double dvar = 0; for (int i = 0; i < Period; i++) if (rets[i] < 0) dvar += rets[i] * rets[i]; double denom = Math.Sqrt(dvar / Period);"
            } else {
                "double var = 0; for (int i = 0; i < Period; i++) var += Math.Pow(rets[i] - mean, 2); double denom = Math.Sqrt(var / Period);"
            };
            p.on_bar_update = format!("\t\t\tif (CurrentBar < Period + 1) return;\n\t\t\tdouble[] rets = new double[Period];\n\t\t\tdouble mean = 0;\n\t\t\tfor (int i = 0; i < Period; i++) {{ rets[i] = Close[i + 1] > 0 ? (Close[i] - Close[i + 1]) / Close[i + 1] : 0; mean += rets[i]; }}\n\t\t\tmean /= Period;\n\t\t\t{var_calc}\n\t\t\tValues[0][0] = denom > 1e-9 ? mean / denom : 0.0;\n");
        }
        "Hurst" => {
            p.defaults.push_str("\t\t\t\tAddPlot(Brushes.RoyalBlue, \"Hurst\");\n\t\t\t\tAddLine(Brushes.Gray, 0.5, \"Random 0.5\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period + 1) return;\n\t\t\tdouble mean = 0;\n\t\t\tdouble[] r = new double[Period];\n\t\t\tfor (int i = 0; i < Period; i++) { r[i] = Close[i] - Close[i + 1]; mean += r[i]; }\n\t\t\tmean /= Period;\n\t\t\tdouble cum = 0, maxC = double.MinValue, minC = double.MaxValue, var = 0;\n\t\t\tfor (int i = Period - 1; i >= 0; i--) { double d = r[i] - mean; cum += d; if (cum > maxC) maxC = cum; if (cum < minC) minC = cum; var += d * d; }\n\t\t\tdouble s = Math.Sqrt(var / Period);\n\t\t\tdouble rs = s > 1e-9 ? (maxC - minC) / s : 1.0;\n\t\t\tValues[0][0] = rs > 1e-9 ? Math.Log(rs) / Math.Log(Period) : 0.5;\n".into();
        }
        "Autocorr" => {
            p.defaults.push_str("\t\t\t\tAddPlot(Brushes.RoyalBlue, \"Autocorr\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"0\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period + 2) return;\n\t\t\tdouble mean = 0;\n\t\t\tdouble[] r = new double[Period + 1];\n\t\t\tfor (int i = 0; i <= Period; i++) { r[i] = Close[i] - Close[i + 1]; if (i < Period) mean += r[i]; }\n\t\t\tmean /= Period;\n\t\t\tdouble num = 0, den = 0;\n\t\t\tfor (int i = 0; i < Period; i++) { num += (r[i] - mean) * (r[i + 1] - mean); den += (r[i] - mean) * (r[i] - mean); }\n\t\t\tValues[0][0] = den > 1e-9 ? num / den : 0.0;\n".into();
        }
        "EfficiencyRatio" => {
            p.defaults.push_str(&format!("\t\t\t\tAddPlot(Brushes.ForestGreen, \"ER\");\n\t\t\t\tAddLine(Brushes.Gray, {mult}, \"Umbral\");\n"));
            p.on_bar_update = "\t\t\tif (CurrentBar < Period + 1) return;\n\t\t\tdouble net = Math.Abs(Close[0] - Close[Period]);\n\t\t\tdouble path = 0;\n\t\t\tfor (int i = 0; i < Period; i++) path += Math.Abs(Close[i] - Close[i + 1]);\n\t\t\tValues[0][0] = path > 1e-9 ? net / path : 0.0;\n".into();
        }
        "VarianceRatio" => {
            p.defaults.push_str("\t\t\t\tAddPlot(Brushes.RoyalBlue, \"VarRatio\");\n\t\t\t\tAddLine(Brushes.Gray, 1.0, \"1.0\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period + 4) return;\n\t\t\tdouble v1 = 0, v4 = 0;\n\t\t\tfor (int i = 0; i < Period; i++) { double d1 = Close[i] - Close[i + 1]; v1 += d1 * d1; }\n\t\t\tfor (int i = 0; i < Period; i++) { double d4 = Close[i] - Close[i + 4]; v4 += d4 * d4; }\n\t\t\tValues[0][0] = v1 > 1e-9 ? (v4 / (4.0 * v1)) : 1.0;\n".into();
        }
        "MedianFilter" => {
            p.defaults.push_str("\t\t\t\tAddPlot(new Stroke(Brushes.Black, 2), PlotStyle.Line, \"Mediana\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble[] arr = new double[Period];\n\t\t\tfor (int i = 0; i < Period; i++) arr[i] = Close[i];\n\t\t\tArray.Sort(arr);\n\t\t\tValues[0][0] = arr[Period / 2];\n".into();
        }
        "MadBands" => {
            p.defaults.push_str("\t\t\t\tAddPlot(Brushes.Black, \"Mediana\");\n\t\t\t\tAddPlot(Brushes.SteelBlue, \"UpperMAD\");\n\t\t\t\tAddPlot(Brushes.SteelBlue, \"LowerMAD\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble[] arr = new double[Period];\n\t\t\tfor (int i = 0; i < Period; i++) arr[i] = Close[i];\n\t\t\tArray.Sort(arr);\n\t\t\tdouble med = arr[Period / 2];\n\t\t\tdouble[] dev = new double[Period];\n\t\t\tfor (int i = 0; i < Period; i++) dev[i] = Math.Abs(Close[i] - med);\n\t\t\tArray.Sort(dev);\n\t\t\tdouble mad = dev[Period / 2];\n\t\t\tValues[0][0] = med;\n\t\t\tValues[1][0] = med + mad * Multiplier;\n\t\t\tValues[2][0] = med - mad * Multiplier;\n".into();
        }
        "LogReturn" => {
            p.defaults.push_str("\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, \"LogRet%\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"0\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period || Close[Period] <= 0 || Close[0] <= 0) return;\n\t\t\tdouble v = Math.Log(Close[0] / Close[Period]) * Multiplier;\n\t\t\tValues[0][0] = v;\n\t\t\tPlotBrushes[0][0] = v >= 0 ? Brushes.ForestGreen : Brushes.Crimson;\n".into();
        }
        "BarsSinceHigh" => {
            p.defaults.push_str("\t\t\t\tAddPlot(Brushes.DarkOrange, \"BarsSinceHigh\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tint idx = 0; double best = High[0];\n\t\t\tfor (int i = 1; i < Period; i++) if (High[i] > best) { best = High[i]; idx = i; }\n\t\t\tValues[0][0] = idx;\n".into();
        }
        "TailRatio" => {
            p.defaults.push_str("\t\t\t\tAddPlot(Brushes.RoyalBlue, \"TailRatio\");\n\t\t\t\tAddLine(Brushes.Gray, 1.0, \"1.0\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period + 1) return;\n\t\t\tdouble[] r = new double[Period];\n\t\t\tfor (int i = 0; i < Period; i++) r[i] = Close[i] - Close[i + 1];\n\t\t\tArray.Sort(r);\n\t\t\tdouble lo = Math.Abs(r[Math.Max(0, Period / 20)]);\n\t\t\tdouble hi = Math.Abs(r[Math.Min(Period - 1, Period - 1 - Period / 20)]);\n\t\t\tValues[0][0] = lo > 1e-9 ? hi / lo : 1.0;\n".into();
        }
        "MeanRevBand" => {
            p.defaults.push_str("\t\t\t\tAddPlot(Brushes.Black, \"Mean\");\n\t\t\t\tAddPlot(Brushes.Crimson, \"SellZone\");\n\t\t\t\tAddPlot(Brushes.ForestGreen, \"BuyZone\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble m = SMA(Period)[0];\n\t\t\tdouble s = StdDev(Period)[0] * Multiplier;\n\t\t\tValues[0][0] = m;\n\t\t\tValues[1][0] = m + s;\n\t\t\tValues[2][0] = m - s;\n".into();
        }
        _ => {
            p.defaults.push_str("\t\t\t\tAddPlot(Brushes.DarkSlateBlue, \"SignEntropy\");\n\t\t\t\tAddLine(Brushes.Gray, 0.5, \"0.5\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period + 2) return;\n\t\t\tint flips = 0;\n\t\t\tfor (int i = 0; i < Period; i++) if ((Close[i] - Close[i + 1]) * (Close[i + 1] - Close[i + 2]) < 0) flips++;\n\t\t\tValues[0][0] = flips / (double)Period;\n".into();
        }
    }
    p
}

pub fn emit_multi_market(spec: &IndicatorSpec, mode: &str, period: u32, mult: f64) -> GeneratedParts {
    let mut p = GeneratedParts::empty();
    let tag = escape_cs(&spec.class_name);
    p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tMultiplier = {mult};\n");
    p.properties = format!(
        "{}{}",
        int_prop("Period", "Periodo", 1, 1),
        double_prop("Multiplier", "Factor", "0.1", 2)
    );
    set_params(&mut p, &[("int", "Period", "period"), ("double", "Multiplier", "multiplier")]);

    match mode {
        "SpreadHud" => {
            p.calculate_mode = "Calculate.OnEachTick";
            p.on_bar_update = format!(
                "\t\t\tdouble ask = GetCurrentAsk();\n\t\t\tdouble bid = GetCurrentBid();\n\t\t\tdouble spr = ask > 0 && bid > 0 ? Math.Max(0.0, ask - bid) : TickSize;\n\t\t\tdouble ticks = spr / Math.Max(1e-9, TickSize);\n\t\t\tdouble usd = spr * Instrument.MasterInstrument.PointValue;\n\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"Spread: {{0:0.0}} ticks (${{1:0.00}})\", ticks, usd);\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
            );
        }
        "AtrTicks" => {
            p.defaults.push_str("\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, \"ATR Ticks\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tValues[0][0] = Math.Round((ATR(Period)[0] / Math.Max(1e-9, TickSize)) * Multiplier);\n".into();
        }
        "PipCounter" => {
            p.on_bar_update = format!(
                "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble pipSize = Math.Max(1e-9, TickSize * Multiplier);\n\t\t\tdouble curPips = (High[0] - Low[0]) / pipSize;\n\t\t\tdouble atrPips = ATR(Period)[0] / pipSize;\n\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"Barra: {{0:0.0}} pips | ATR({{1}}): {{2:0.0}} pips\", curPips, Period, atrPips);\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
            );
        }
        "AdrBands" => {
            p.fields = "\t\tprivate readonly List<double> dayRanges = new List<double>();\n\t\tprivate double sHigh, sLow, sOpen;\n".into();
            p.defaults.push_str("\t\t\t\tAddPlot(Brushes.Crimson, \"ADR High\");\n\t\t\t\tAddPlot(Brushes.ForestGreen, \"ADR Low\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar == 0) { sHigh = High[0]; sLow = Low[0]; sOpen = Open[0]; return; }\n\t\t\tif (Bars.IsFirstBarOfSession) { dayRanges.Add(sHigh - sLow); if (dayRanges.Count > Period) dayRanges.RemoveAt(0); sHigh = High[0]; sLow = Low[0]; sOpen = Open[0]; }\n\t\t\telse { if (High[0] > sHigh) sHigh = High[0]; if (Low[0] < sLow) sLow = Low[0]; }\n\t\t\tif (dayRanges.Count == 0) return;\n\t\t\tdouble sum = 0; foreach (double r in dayRanges) sum += r;\n\t\t\tdouble adr = (sum / dayRanges.Count) * Multiplier;\n\t\t\tValues[0][0] = sLow + adr;\n\t\t\tValues[1][0] = sHigh - adr;\n".into();
        }
        "PointHud" => {
            p.on_bar_update = format!(
                "\t\t\tdouble pv = Instrument.MasterInstrument.PointValue;\n\t\t\tdouble tpp = 1.0 / Math.Max(1e-9, TickSize);\n\t\t\tdouble costN = Period * TickSize * pv;\n\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"Punto ${{0:0.00}} | {{1:0}} ticks/pt | {{2}} ticks = ${{3:0.00}}\", pv, tpp, Period, costN);\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
            );
        }
        "MiniMicro" => {
            p.on_bar_update = format!(
                "\t\t\tdouble micro = Period * Multiplier;\n\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"{{0}} Mini = {{1:0}} Micros (escala 1:{{2:0}})\", Period, micro, Multiplier);\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
            );
        }
        "Base100" => {
            p.fields = "\t\tprivate double sOpen;\n".into();
            p.defaults.push_str("\t\t\t\tAddPlot(Brushes.RoyalBlue, \"Base100\");\n\t\t\t\tAddLine(Brushes.Gray, 100, \"Apertura\");\n");
            p.on_bar_update = "\t\t\tif (Bars.IsFirstBarOfSession || CurrentBar == 0) sOpen = Math.Max(1e-9, Open[0]);\n\t\t\tValues[0][0] = (Close[0] / sOpen) * Multiplier;\n".into();
        }
        "GapAtr" => {
            p.fields = "\t\tprivate double gapPts;\n".into();
            p.defaults.push_str("\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, \"Gap/ATR\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"0\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar > 0 && Bars.IsFirstBarOfSession) gapPts = Open[0] - Close[1];\n\t\t\tif (CurrentBar < Period) return;\n\t\t\tValues[0][0] = gapPts / Math.Max(TickSize, ATR(Period)[0]);\n".into();
        }
        "BreakoutScore" => {
            p.defaults.push_str("\t\t\t\tAddPlot(new Stroke(Brushes.ForestGreen, 2), PlotStyle.Bar, \"BreakoutScore\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"0\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble rng = Math.Max(TickSize, High[0] - Low[0]);\n\t\t\tdouble clv = ((Close[0] - Low[0]) - (High[0] - Close[0])) / rng;\n\t\t\tdouble rvol = Volume[0] / Math.Max(1.0, SMA(Volume, Period)[0]);\n\t\t\tdouble sc = clv * rvol;\n\t\t\tValues[0][0] = sc;\n\t\t\tPlotBrushes[0][0] = sc >= 0 ? Brushes.ForestGreen : Brushes.Crimson;\n".into();
        }
        "EmaAlign4" => {
            p.defaults.push_str("\t\t\t\tAddPlot(new Stroke(Brushes.ForestGreen, 2), PlotStyle.Bar, \"Align4\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"0\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tint sc = 0;\n\t\t\tsc += Close[0] > EMA(9)[0] ? 1 : -1;\n\t\t\tsc += Close[0] > EMA(21)[0] ? 1 : -1;\n\t\t\tsc += Close[0] > EMA(50)[0] ? 1 : -1;\n\t\t\tsc += Close[0] > EMA(Period)[0] ? 1 : -1;\n\t\t\tValues[0][0] = sc;\n\t\t\tPlotBrushes[0][0] = sc >= 2 ? Brushes.ForestGreen : (sc <= -2 ? Brushes.Crimson : Brushes.Gray);\n".into();
        }
        "PullbackZone" => {
            p.defaults.push_str("\t\t\t\tAddPlot(Brushes.Black, \"EMA\");\n\t\t\t\tAddPlot(Brushes.SteelBlue, \"ZoneHigh\");\n\t\t\t\tAddPlot(Brushes.SteelBlue, \"ZoneLow\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble e = EMA(Period)[0];\n\t\t\tdouble b = ATR(Period)[0] * Multiplier;\n\t\t\tValues[0][0] = e;\n\t\t\tValues[1][0] = e + b;\n\t\t\tValues[2][0] = e - b;\n".into();
        }
        "ValueArea" => {
            p.fields = "\t\tprivate double cumPv, cumVol, cumPv2;\n".into();
            p.defaults.push_str("\t\t\t\tAddPlot(Brushes.Black, \"VWAP\");\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"VAH\");\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"VAL\");\n");
            p.on_bar_update = "\t\t\tif (Bars.IsFirstBarOfSession || CurrentBar == 0) { cumPv = 0; cumVol = 0; cumPv2 = 0; }\n\t\t\tdouble tp = (High[0] + Low[0] + Close[0]) / 3.0;\n\t\t\tdouble v = Math.Max(1.0, Volume[0]);\n\t\t\tcumPv += tp * v; cumVol += v; cumPv2 += tp * tp * v;\n\t\t\tdouble vwap = cumPv / cumVol;\n\t\t\tdouble sd = Math.Sqrt(Math.Max(0.0, (cumPv2 / cumVol) - vwap * vwap));\n\t\t\tValues[0][0] = vwap;\n\t\t\tValues[1][0] = vwap + sd * Multiplier;\n\t\t\tValues[2][0] = vwap - sd * Multiplier;\n".into();
        }
        "VwapCrosses" => {
            p.fields = "\t\tprivate double cumPv, cumVol, prevVwap;\n\t\tprivate int crosses;\n".into();
            p.defaults.push_str("\t\t\t\tAddPlot(Brushes.DarkOrange, \"Crosses\");\n\t\t\t\tAddLine(Brushes.Crimson, 6, \"Chop\");\n");
            p.on_bar_update = "\t\t\tif (Bars.IsFirstBarOfSession || CurrentBar == 0) { cumPv = 0; cumVol = 0; crosses = 0; prevVwap = Close[0]; }\n\t\t\tdouble tp = (High[0] + Low[0] + Close[0]) / 3.0;\n\t\t\tdouble v = Math.Max(1.0, Volume[0]);\n\t\t\tcumPv += tp * v; cumVol += v;\n\t\t\tdouble vwap = cumPv / cumVol;\n\t\t\tif (CurrentBar > 0 && ((Close[1] < prevVwap && Close[0] > vwap) || (Close[1] > prevVwap && Close[0] < vwap))) crosses++;\n\t\t\tprevVwap = vwap;\n\t\t\tValues[0][0] = crosses;\n".into();
        }
        "Choppiness" => {
            p.defaults.push_str("\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, \"CHOP\");\n\t\t\t\tAddLine(Brushes.Crimson, 61.8, \"Lateral\");\n\t\t\t\tAddLine(Brushes.ForestGreen, 38.2, \"Tendencia\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period + 1) return;\n\t\t\tdouble atrSum = 0;\n\t\t\tfor (int i = 0; i < Period; i++) atrSum += ATR(1)[i];\n\t\t\tdouble hl = Math.Max(TickSize, MAX(High, Period)[0] - MIN(Low, Period)[0]);\n\t\t\tValues[0][0] = 100.0 * Math.Log10(Math.Max(1e-9, atrSum / hl)) / Math.Log10(Math.Max(2, Period));\n".into();
        }
        "RegimeBadge" => {
            p.on_bar_update = format!(
                "\t\t\tif (CurrentBar < Period * 2) return;\n\t\t\tdouble adx = ADX(Period)[0];\n\t\t\tbool trend = adx >= Multiplier;\n\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"Regimen: {{0}} (ADX {{1:0.0}})\", trend ? \"TENDENCIA\" : \"RANGO\", adx);\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, trend ? Brushes.ForestGreen : Brushes.DarkOrange, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
            );
        }
        "VolStop" => {
            p.fields = "\t\tprivate double stopLine;\n\t\tprivate int dir = 1;\n".into();
            p.defaults.push_str("\t\t\t\tAddPlot(new Stroke(Brushes.ForestGreen, 2), PlotStyle.Line, \"VolStop\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) { stopLine = Close[0]; return; }\n\t\t\tdouble dist = ATR(Period)[0] * Multiplier;\n\t\t\tif (dir == 1) { stopLine = Math.Max(stopLine, Close[0] - dist); if (Close[0] < stopLine) { dir = -1; stopLine = Close[0] + dist; } }\n\t\t\telse { stopLine = Math.Min(stopLine, Close[0] + dist); if (Close[0] > stopLine) { dir = 1; stopLine = Close[0] - dist; } }\n\t\t\tValues[0][0] = stopLine;\n\t\t\tPlotBrushes[0][0] = dir == 1 ? Brushes.ForestGreen : Brushes.Crimson;\n".into();
        }
        "Quadrant" => {
            p.defaults.push_str("\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, \"Cuadrante\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"0\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period + 2) return;\n\t\t\tbool upTrend = Close[0] > EMA(Period)[0];\n\t\t\tbool upMom = RSI(14, 3)[0] >= 50.0;\n\t\t\tint q = upTrend ? (upMom ? 2 : 1) : (upMom ? -1 : -2);\n\t\t\tValues[0][0] = q;\n\t\t\tPlotBrushes[0][0] = q > 0 ? Brushes.ForestGreen : Brushes.Crimson;\n".into();
        }
        "SrBands" => {
            p.defaults.push_str("\t\t\t\tAddPlot(Brushes.Crimson, \"Resistencia\");\n\t\t\t\tAddPlot(Brushes.ForestGreen, \"Soporte\");\n");
            p.on_bar_update = "\t\t\tint slow = Math.Max(Period + 1, (int)Math.Round(Multiplier));\n\t\t\tif (CurrentBar < slow) return;\n\t\t\tValues[0][0] = (MAX(High, Period)[0] + MAX(High, slow)[0]) * 0.5;\n\t\t\tValues[1][0] = (MIN(Low, Period)[0] + MIN(Low, slow)[0]) * 0.5;\n".into();
        }
        "ReadinessHud" => {
            p.on_bar_update = format!(
                "\t\t\tif (CurrentBar < Period * 2) return;\n\t\t\tbool trendOk = ADX(14)[0] >= 20;\n\t\t\tbool emaOk = Close[0] > EMA(Period)[0];\n\t\t\tbool volOk = Volume[0] >= SMA(Volume, Period)[0] * 0.8;\n\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"Checklist | ADX:{{0}} | Sesgo:{{1}} | Vol:{{2}}\", trendOk ? \"OK\" : \"BAJO\", emaOk ? \"LARGO\" : \"CORTO\", volOk ? \"ACTIVO\" : \"SECO\");\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
            );
        }
        _ => {
            p.fields = "\t\tprivate double cumPv, cumVol, sOpen;\n".into();
            p.on_bar_update = format!(
                "\t\t\tif (Bars.IsFirstBarOfSession || CurrentBar == 0) {{ cumPv = 0; cumVol = 0; sOpen = Open[0]; }}\n\t\t\tdouble tp = (High[0] + Low[0] + Close[0]) / 3.0;\n\t\t\tdouble v = Math.Max(1.0, Volume[0]);\n\t\t\tcumPv += tp * v; cumVol += v;\n\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble vwap = cumPv / cumVol;\n\t\t\tdouble ema = EMA(Period)[0];\n\t\t\tstring txt = string.Format(CultureInfo.InvariantCulture, \"Apertura:{{0}} | VWAP:{{1}} | EMA:{{2}}\", Close[0] >= sOpen ? \"+\" : \"-\", Close[0] >= vwap ? \"+\" : \"-\", Close[0] >= ema ? \"+\" : \"-\");\n\t\t\tDraw.TextFixed(this, \"{tag}\", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont(\"Segoe UI\", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);\n"
            );
        }
    }
    p
}
