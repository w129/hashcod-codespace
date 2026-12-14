use crate::codegen_extra::{emit_multi_market, emit_quant_stat, emit_risk_hud, emit_session_window};
use crate::schema::{Formula, IndicatorSpec};

pub struct GeneratedParts {
    pub fields: String,
    pub defaults: String,
    pub data_loaded: String,
    pub on_bar_update: String,
    pub properties: String,
    pub param_sig: String,
    pub param_call: String,
    pub param_cache_assign: String,
    pub param_cache_cmp: String,
    pub calculate_mode: &'static str,
    pub has_hud: bool,
}

impl GeneratedParts {
    pub fn empty() -> Self {
        Self {
            fields: String::new(),
            defaults: String::new(),
            data_loaded: String::new(),
            on_bar_update: String::new(),
            properties: String::new(),
            param_sig: String::new(),
            param_call: String::new(),
            param_cache_assign: String::new(),
            param_cache_cmp: String::new(),
            calculate_mode: "Calculate.OnBarClose",
            has_hud: false,
        }
    }
}

pub fn escape_cs(s: &str) -> String {
    s.replace('\\', "\\\\").replace('"', "\\\"")
}

pub fn int_prop(name: &str, label: &str, min: i32, order: i32) -> String {
    format!(
        "\t\t[NinjaScriptProperty]\n\t\t[Range({min}, int.MaxValue)]\n\t\t[Display(Name = \"{label}\", Order = {order}, GroupName = \"Parametros\")]\n\t\tpublic int {name} {{ get; set; }}\n"
    )
}

pub fn double_prop(name: &str, label: &str, min: &str, order: i32) -> String {
    format!(
        "\t\t[NinjaScriptProperty]\n\t\t[Range({min}, double.MaxValue)]\n\t\t[Display(Name = \"{label}\", Order = {order}, GroupName = \"Parametros\")]\n\t\tpublic double {name} {{ get; set; }}\n"
    )
}

pub fn set_params(p: &mut GeneratedParts, params: &[(&str, &str, &str)]) {
    // (cs_type, prop_name, arg_name)
    let sig: Vec<String> = params.iter().map(|(t, _, a)| format!("{t} {a}")).collect();
    let call: Vec<String> = params.iter().map(|(_, _, a)| (*a).to_string()).collect();
    let assign: Vec<String> = params
        .iter()
        .map(|(_, prop, a)| format!("cache{prop} = {a};"))
        .collect();
    let cmp: Vec<String> = params
        .iter()
        .map(|(t, prop, a)| {
            if *t == "double" {
                format!("Math.Abs(cache.{prop} - {a}) < 1e-9")
            } else {
                format!("cache.{prop} == {a}")
            }
        })
        .collect();
    p.param_sig = sig.join(", ");
    p.param_call = call.join(", ");
    p.param_cache_assign = assign.join(" ");
    p.param_cache_cmp = cmp.join(" && ");
}

fn upgrade_thin_plots(defaults: &str) -> String {
    let mut out = defaults
        .lines()
        .map(|line| {
            let trimmed = line.trim();
            if let Some(inner) = trimmed
                .strip_prefix("AddPlot(Brushes.")
                .and_then(|s| s.strip_suffix(");"))
            {
                if let Some((brush_name, label)) = inner.split_once(", ") {
                    if !brush_name.contains('(') && !brush_name.contains(' ') {
                        let indent = &line[..line.len() - line.trim_start().len()];
                        return format!(
                            "{indent}AddPlot(new Stroke(Brushes.{brush_name}, 2), PlotStyle.Line, {label});"
                        );
                    }
                }
            }
            line.to_string()
        })
        .collect::<Vec<_>>()
        .join("\n");
    if defaults.ends_with('\n') && !out.is_empty() {
        out.push('\n');
    }
    out
}

fn build_fields_summary(properties: &str, defaults: &str) -> String {
    let mut pairs: Vec<String> = Vec::new();
    let lines: Vec<&str> = properties.lines().collect();
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i].trim();
        if let Some(after_name) = line.strip_prefix("[Display(Name = \"") {
            let label = after_name.split('"').next().unwrap_or("").trim();
            if i + 1 < lines.len() {
                let prop_line = lines[i + 1].trim();
                // e.g. "public int Period { get; set; }"
                let tokens: Vec<&str> = prop_line.split_whitespace().collect();
                if tokens.len() >= 3 {
                    let prop_name = tokens[2];
                    let needle = format!("{prop_name} = ");
                    let def_val = defaults
                        .lines()
                        .find_map(|dl| {
                            let t = dl.trim();
                            t.strip_prefix(&needle)
                                .map(|rest| rest.trim_end_matches(';').trim().to_string())
                        })
                        .unwrap_or_else(|| "auto".to_string());
                    if !label.is_empty() {
                        pairs.push(format!("{label}={def_val}"));
                    }
                }
            }
        }
        i += 1;
    }
    if pairs.is_empty() {
        "Sin parametros obligatorios (MostrarGuia=true)".to_string()
    } else {
        pairs.join(" | ")
    }
}

pub fn render_indicator(spec: &IndicatorSpec) -> String {
    let mut parts = match &spec.formula {
        Formula::RiskHud { hud_mode, param_a, param_b, param_c } => {
            emit_risk_hud(spec, hud_mode, *param_a, *param_b, *param_c)
        }
        Formula::SessionWindow { window_mode, start_hhmm, end_hhmm } => {
            emit_session_window(spec, window_mode, *start_hhmm, *end_hhmm)
        }
        Formula::QuantStat { stat_mode, period, mult } => {
            emit_quant_stat(spec, stat_mode, *period, *mult)
        }
        Formula::MultiMarketTool { tool_mode, period, mult } => {
            emit_multi_market(spec, tool_mode, *period, *mult)
        }
        _ => emit_core_formula(spec),
    };

    // High-contrast 2px plot lines visible on both dark and light NinjaTrader 8 charts.
    parts.defaults = parts
        .defaults
        .replace("AddPlot(Brushes.Black, ", "AddPlot(new Stroke(Brushes.Gold, 2), PlotStyle.Line, ")
        .replace("new Stroke(Brushes.Black, ", "new Stroke(Brushes.Gold, ")
        .replace("Brushes.MidnightBlue", "Brushes.DodgerBlue")
        .replace("Brushes.DarkSlateBlue", "Brushes.DeepSkyBlue")
        .replace("Brushes.DarkSlateGray", "Brushes.LightSlateGray");
    parts.defaults = upgrade_thin_plots(&parts.defaults);

    let cls = &spec.class_name;
    let disp = escape_cs(&spec.display_name);
    let cat = escape_cs(spec.category.label_es());
    let about = escape_cs(&spec.about);
    let overlay = if spec.is_overlay { "true" } else { "false" };
    let fields_summary = escape_cs(&build_fields_summary(&parts.properties, &parts.defaults));

    // Add MostrarGuia toggle so every indicator shows its fields & expected chart output in a sleek white/black WPF card.
    parts.defaults.push_str("\t\t\t\tMostrarGuia = true;\n");
    parts.properties.push_str(
        "\t\t[NinjaScriptProperty]\n\t\t[Display(Name = \"Mostrar guia en grafico\", Order = 99, GroupName = \"Visual\")]\n\t\tpublic bool MostrarGuia { get; set; }\n",
    );

    if parts.param_sig.is_empty() {
        parts.param_sig = "bool mostrarGuia".to_string();
        parts.param_call = "mostrarGuia".to_string();
        parts.param_cache_assign = "cacheMostrarGuia = mostrarGuia;".to_string();
        parts.param_cache_cmp = "cache.MostrarGuia == mostrarGuia".to_string();
    } else {
        parts.param_sig.push_str(", bool mostrarGuia");
        parts.param_call.push_str(", mostrarGuia");
        parts.param_cache_assign.push_str(" cacheMostrarGuia = mostrarGuia;");
        parts.param_cache_cmp.push_str(" && cache.MostrarGuia == mostrarGuia");
    }

    let data_loaded_block = if parts.data_loaded.trim().is_empty() {
        String::new()
    } else {
        format!("\t\t\telse if (State == State.DataLoaded)\n\t\t\t{{\n{}\t\t\t}}\n", parts.data_loaded)
    };

    let transition_block = if parts.has_hud {
        "\t\t\telse if (State == State.Transition)\n\t\t\t{\n\t\t\t\tif (ChartControl != null)\n\t\t\t\t\tChartControl.Dispatcher.InvokeAsync(new Action(SyncHudText));\n\t\t\t}\n"
    } else {
        ""
    };

    let mut ui_fields = String::from("\t\tprivate Border guideCard;\n");
    if parts.has_hud {
        ui_fields.push_str("\t\tprivate TextBlock hudValue;\n\t\tprivate string lastHudText = \"\";\n");
    }
    let fields_block = if parts.fields.trim().is_empty() {
        format!("{ui_fields}\n")
    } else {
        format!("{}{ui_fields}\n", parts.fields)
    };

    let hud_helpers = if parts.has_hud {
        "\t\tprivate void UpdateHud(string text)\n\t\t{\n\t\t\tlastHudText = text ?? \"\";\n\t\t\tif (ChartControl == null) return;\n\t\t\tif (State != State.Realtime && CurrentBar < Count - 2) return;\n\t\t\tChartControl.Dispatcher.InvokeAsync(new Action(SyncHudText));\n\t\t}\n\n\t\tprivate void SyncHudText()\n\t\t{\n\t\t\tif (hudValue != null && !string.IsNullOrEmpty(lastHudText))\n\t\t\t\thudValue.Text = lastHudText;\n\t\t}\n\n"
    } else {
        ""
    };

    let mount_guard = if parts.has_hud {
        "if (ChartControl == null || guideCard != null) return;"
    } else {
        "if (!MostrarGuia || ChartControl == null || guideCard != null) return;"
    };
    let card_max_width = if parts.has_hud { "360" } else { "340" };
    let card_halign = if parts.has_hud { "HorizontalAlignment.Right" } else { "HorizontalAlignment.Left" };
    let card_valign = if parts.has_hud { "VerticalAlignment.Top" } else { "VerticalAlignment.Bottom" };
    let open_init = if parts.has_hud { "bool open = MostrarGuia;" } else { "bool open = true;" };
    let arrow_init = if parts.has_hud { "open ? \"▾\" : \"▸\"" } else { "\"▾\"" };
    let body_vis_init = if parts.has_hud {
        "open ? Visibility.Visible : Visibility.Collapsed"
    } else {
        "Visibility.Visible"
    };
    let hud_box_code = if parts.has_hud {
        "\t\t\thudValue = new TextBlock\n\t\t\t{\n\t\t\t\tText = string.IsNullOrEmpty(lastHudText) ? \"Calculando...\" : lastHudText,\n\t\t\t\tForeground = Brushes.Black,\n\t\t\t\tFontSize = 12.5,\n\t\t\t\tFontWeight = FontWeights.Bold,\n\t\t\t\tTextWrapping = TextWrapping.Wrap\n\t\t\t};\n\t\t\tBorder hudBox = new Border\n\t\t\t{\n\t\t\t\tBackground = FrozenBrush(244, 244, 245),\n\t\t\t\tBorderBrush = FrozenBrush(212, 212, 216),\n\t\t\t\tBorderThickness = new Thickness(1),\n\t\t\t\tCornerRadius = new CornerRadius(7),\n\t\t\t\tPadding = new Thickness(8, 6, 8, 6),\n\t\t\t\tMargin = new Thickness(0, 6, 0, 0),\n\t\t\t\tChild = hudValue\n\t\t\t};\n"
    } else {
        ""
    };
    let hud_root_add = if parts.has_hud {
        "\t\t\troot.Children.Add(hudBox);\n"
    } else {
        ""
    };
    let unmount_hud = if parts.has_hud {
        "\t\t\t\thudValue = null;\n"
    } else {
        ""
    };

    let sig_with_comma = if parts.param_sig.is_empty() {
        String::new()
    } else {
        format!(", {}", parts.param_sig)
    };
    let call_with_comma = if parts.param_call.is_empty() {
        String::new()
    } else {
        format!(", {}", parts.param_call)
    };
    let cache_cond_clause = if parts.param_cache_cmp.is_empty() {
        String::new()
    } else {
        format!(
            " && {}",
            parts
                .param_cache_cmp
                .replace("cache.", &format!("cache{cls}[idx]."))
        )
    };
    let prop_init_raw = parts
        .param_cache_assign
        .replace("cache", "")
        .replace(';', ",")
        .trim_end_matches(',')
        .trim()
        .to_string();
    let ctor_expr = if prop_init_raw.is_empty() {
        format!("new {cls}()")
    } else {
        format!("new {cls}() {{ {prop_init_raw} }}")
    };

    format!(
"// {disp} para NinjaTrader 8.
// Categoria: {cat} | Generado y validado con esquema tipado Serde (serde-rs/serde).
// Copia este archivo en Documentos\\NinjaTrader 8\\bin\\Custom\\Indicators\\ y compila con F5.
// Solo analisis y dibujo sobre el grafico. No envia ordenes.
#region Using declarations
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Input;
using System.Windows.Media;
using System.Xml.Serialization;
using NinjaTrader.Data;
using NinjaTrader.Gui;
using NinjaTrader.Gui.Chart;
using NinjaTrader.Gui.Tools;
using NinjaTrader.NinjaScript;
using NinjaTrader.NinjaScript.DrawingTools;
#endregion

namespace NinjaTrader.NinjaScript.Indicators
{{
\tpublic class {cls} : Indicator
\t{{
{fields_block}\t\tprotected override void OnStateChange()
\t\t{{
\t\t\tif (State == State.SetDefaults)
\t\t\t{{
\t\t\t\tName = \"{disp}\";
\t\t\t\tDescription = \"{about} No envia ordenes.\";
\t\t\t\tCalculate = {calc_mode};
\t\t\t\tIsOverlay = {overlay};
\t\t\t\tDisplayInDataBox = true;
\t\t\t\tDrawOnPricePanel = {overlay};
\t\t\t\tPaintPriceMarkers = false;
\t\t\t\tIsSuspendedWhileInactive = true;
{defaults}\t\t\t}}
{data_loaded_block}\t\t\telse if (State == State.Historical)
\t\t\t{{
\t\t\t\tif (ChartControl != null)
\t\t\t\t\tChartControl.Dispatcher.InvokeAsync(new Action(MountGuideCard));
\t\t\t}}
{transition_block}\t\t\telse if (State == State.Terminated)
\t\t\t{{
\t\t\t\tif (ChartControl != null)
\t\t\t\t\tChartControl.Dispatcher.InvokeAsync(new Action(UnmountGuideCard));
\t\t\t}}
\t\t}}

\t\tprivate static SolidColorBrush FrozenBrush(byte r, byte g, byte b)
\t\t{{
\t\t\tSolidColorBrush brush = new SolidColorBrush(Color.FromRgb(r, g, b));
\t\t\tbrush.Freeze();
\t\t\treturn brush;
\t\t}}

{hud_helpers}\t\tprivate void MountGuideCard()
\t\t{{
\t\t\t{mount_guard}
\t\t\tFontFamily font = new FontFamily(\"Segoe UI\");
\t\t\tBorder card = new Border
\t\t\t{{
\t\t\t\tBackground = Brushes.White,
\t\t\t\tBorderBrush = FrozenBrush(212, 212, 216),
\t\t\t\tBorderThickness = new Thickness(1.5),
\t\t\t\tCornerRadius = new CornerRadius(10),
\t\t\t\tPadding = new Thickness(10, 8, 10, 8),
\t\t\t\tMargin = new Thickness(12),
\t\t\t\tMaxWidth = {card_max_width},
\t\t\t\tHorizontalAlignment = {card_halign},
\t\t\t\tVerticalAlignment = {card_valign}
\t\t\t}};
\t\t\tTextElement.SetForeground(card, Brushes.Black);
\t\t\tTextElement.SetFontFamily(card, font);
\t\t\tStyle textStyle = new Style(typeof(TextBlock));
\t\t\ttextStyle.Setters.Add(new Setter(TextBlock.ForegroundProperty, Brushes.Black));
\t\t\ttextStyle.Setters.Add(new Setter(TextBlock.FontFamilyProperty, font));
\t\t\tcard.Resources[typeof(TextBlock)] = textStyle;

\t\t\t{open_init}
\t\t\tTextBlock arrow = new TextBlock {{ Text = {arrow_init}, Foreground = Brushes.Black, FontSize = 11.5, FontWeight = FontWeights.Bold, Margin = new Thickness(8, 0, 0, 0), VerticalAlignment = VerticalAlignment.Center }};
\t\t\tBorder badge = new Border
\t\t\t{{
\t\t\t\tBackground = FrozenBrush(244, 244, 245),
\t\t\t\tBorderBrush = FrozenBrush(212, 212, 216),
\t\t\t\tBorderThickness = new Thickness(1),
\t\t\t\tCornerRadius = new CornerRadius(5),
\t\t\t\tPadding = new Thickness(6, 1, 6, 1),
\t\t\t\tMargin = new Thickness(8, 0, 0, 0),
\t\t\t\tVerticalAlignment = VerticalAlignment.Center,
\t\t\t\tChild = new TextBlock {{ Text = \"{cat}\", Foreground = Brushes.Black, FontSize = 10, FontWeight = FontWeights.SemiBold }}
\t\t\t}};
\t\t\tGrid headerGrid = new Grid();
\t\t\theaderGrid.ColumnDefinitions.Add(new ColumnDefinition {{ Width = new GridLength(1, GridUnitType.Star) }});
\t\t\theaderGrid.ColumnDefinitions.Add(new ColumnDefinition {{ Width = GridLength.Auto }});
\t\t\theaderGrid.ColumnDefinitions.Add(new ColumnDefinition {{ Width = GridLength.Auto }});
\t\t\tTextBlock title = new TextBlock {{ Text = \"{disp}\", Foreground = Brushes.Black, FontSize = 12.5, FontWeight = FontWeights.Bold, VerticalAlignment = VerticalAlignment.Center }};
\t\t\tGrid.SetColumn(title, 0);
\t\t\tGrid.SetColumn(badge, 1);
\t\t\tGrid.SetColumn(arrow, 2);
\t\t\theaderGrid.Children.Add(title);
\t\t\theaderGrid.Children.Add(badge);
\t\t\theaderGrid.Children.Add(arrow);

\t\t\tBorder headerBar = new Border {{ Background = Brushes.White, Cursor = Cursors.Hand, Child = headerGrid }};
{hud_box_code}\t\t\tStackPanel body = new StackPanel();
\t\t\tbody.Children.Add(new TextBlock {{ Text = \"Que poner en cada campo (Ctrl+I):\", Foreground = Brushes.Black, FontSize = 11, FontWeight = FontWeights.Bold, Margin = new Thickness(0, 0, 0, 2) }});
\t\t\tbody.Children.Add(new TextBlock {{ Text = \"{fields_summary}\", Foreground = Brushes.Black, FontSize = 11, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 0, 0, 5) }});
\t\t\tbody.Children.Add(new TextBlock {{ Text = \"Que esperar al ejecutar:\", Foreground = Brushes.Black, FontSize = 11, FontWeight = FontWeights.Bold, Margin = new Thickness(0, 0, 0, 2) }});
\t\t\tbody.Children.Add(new TextBlock {{ Text = \"{about}\", Foreground = Brushes.Black, FontSize = 11, TextWrapping = TextWrapping.Wrap }});

\t\t\tBorder bodyBox = new Border
\t\t\t{{
\t\t\t\tBorderBrush = FrozenBrush(228, 228, 231),
\t\t\t\tBorderThickness = new Thickness(0, 1, 0, 0),
\t\t\t\tMargin = new Thickness(0, 6, 0, 0),
\t\t\t\tPadding = new Thickness(0, 6, 0, 0),
\t\t\t\tVisibility = {body_vis_init},
\t\t\t\tChild = body
\t\t\t}};
\t\t\theaderBar.MouseLeftButtonDown += delegate(object s, MouseButtonEventArgs e)
\t\t\t{{
\t\t\t\topen = !open;
\t\t\t\tarrow.Text = open ? \"▾\" : \"▸\";
\t\t\t\tbodyBox.Visibility = open ? Visibility.Visible : Visibility.Collapsed;
\t\t\t\te.Handled = true;
\t\t\t}};

\t\t\tStackPanel root = new StackPanel();
\t\t\troot.Children.Add(headerBar);
{hud_root_add}\t\t\troot.Children.Add(bodyBox);
\t\t\tcard.Child = root;
\t\t\tguideCard = card;
\t\t\tUserControlCollection.Add(guideCard);
\t\t}}

\t\tprivate void UnmountGuideCard()
\t\t{{
\t\t\tif (guideCard != null)
\t\t\t{{
\t\t\t\tUserControlCollection.Remove(guideCard);
\t\t\t\tguideCard = null;
{unmount_hud}\t\t\t}}
\t\t}}

\t\tprotected override void OnBarUpdate()
\t\t{{
{on_bar_update}\t\t}}

{properties}\t}}
}}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{{
\tpublic partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
\t{{
\t\tprivate {cls}[] cache{cls};
\t\tpublic {cls} {cls}({param_sig})
\t\t{{
\t\t\treturn {cls}(Input{call_with_comma});
\t\t}}

\t\tpublic {cls} {cls}(ISeries<double> input{sig_with_comma})
\t\t{{
\t\t\tif (cache{cls} != null)
\t\t\t\tfor (int idx = 0; idx < cache{cls}.Length; idx++)
\t\t\t\t\tif (cache{cls}[idx] != null{cache_cond_clause} && cache{cls}[idx].EqualsInput(input))
\t\t\t\t\t\treturn cache{cls}[idx];
\t\t\treturn CacheIndicator<{cls}>({ctor_expr}, input, ref cache{cls});
\t\t}}
\t}}
}}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{{
\tpublic partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
\t{{
\t\tpublic Indicators.{cls} {cls}({param_sig})
\t\t{{
\t\t\treturn indicator.{cls}(Input{call_with_comma});
\t\t}}

\t\tpublic Indicators.{cls} {cls}(ISeries<double> input{sig_with_comma})
\t\t{{
\t\t\treturn indicator.{cls}(input{call_with_comma});
\t\t}}
\t}}
}}

namespace NinjaTrader.NinjaScript.Strategies
{{
\tpublic partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
\t{{
\t\tpublic Indicators.{cls} {cls}({param_sig})
\t\t{{
\t\t\treturn indicator.{cls}(Input{call_with_comma});
\t\t}}

\t\tpublic Indicators.{cls} {cls}(ISeries<double> input{sig_with_comma})
\t\t{{
\t\t\treturn indicator.{cls}(input{call_with_comma});
\t\t}}
\t}}
}}
#endregion
",
        calc_mode = parts.calculate_mode,
        defaults = parts.defaults,
        on_bar_update = parts.on_bar_update,
        properties = parts.properties,
        param_sig = parts.param_sig,
    )
}

fn emit_core_formula(spec: &IndicatorSpec) -> GeneratedParts {
    let mut p = GeneratedParts::empty();
    match &spec.formula {
        // ======================= 1. TREND =======================
        Formula::TripleEma { fast, mid, slow } => {
            p.defaults = format!(
                "\t\t\t\tFastPeriod = {fast};\n\t\t\t\tMidPeriod = {mid};\n\t\t\t\tSlowPeriod = {slow};\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"EMA Rapida\");\n\t\t\t\tAddPlot(Brushes.DarkOrange, \"EMA Media\");\n\t\t\t\tAddPlot(Brushes.DimGray, \"EMA Lenta\");\n"
            );
            p.on_bar_update = "\t\t\tif (CurrentBar < SlowPeriod) return;\n\t\t\tValues[0][0] = EMA(FastPeriod)[0];\n\t\t\tValues[1][0] = EMA(MidPeriod)[0];\n\t\t\tValues[2][0] = EMA(SlowPeriod)[0];\n".into();
            p.properties = format!(
                "{}{}{}",
                int_prop("FastPeriod", "EMA rapida", 2, 1),
                int_prop("MidPeriod", "EMA media", 3, 2),
                int_prop("SlowPeriod", "EMA lenta", 5, 3)
            );
            set_params(&mut p, &[("int", "FastPeriod", "fastPeriod"), ("int", "MidPeriod", "midPeriod"), ("int", "SlowPeriod", "slowPeriod")]);
        }
        Formula::VwapBands { std_mult1, std_mult2 } => {
            p.fields = "\t\tprivate double cumPv;\n\t\tprivate double cumVol;\n\t\tprivate double cumPv2;\n".into();
            p.defaults = format!(
                "\t\t\t\tBand1Mult = {std_mult1};\n\t\t\t\tBand2Mult = {std_mult2};\n\t\t\t\tAddPlot(Brushes.Black, \"VWAP\");\n\t\t\t\tAddPlot(Brushes.SteelBlue, \"Upper1\");\n\t\t\t\tAddPlot(Brushes.SteelBlue, \"Lower1\");\n\t\t\t\tAddPlot(Brushes.LightSlateGray, \"Upper2\");\n\t\t\t\tAddPlot(Brushes.LightSlateGray, \"Lower2\");\n"
            );
            p.on_bar_update = "\t\t\tif (Bars.IsFirstBarOfSession || CurrentBar == 0)\n\t\t\t{\n\t\t\t\tcumPv = 0;\n\t\t\t\tcumVol = 0;\n\t\t\t\tcumPv2 = 0;\n\t\t\t}\n\t\t\tdouble tp = (High[0] + Low[0] + Close[0]) / 3.0;\n\t\t\tdouble v = Math.Max(1.0, Volume[0]);\n\t\t\tcumPv += tp * v;\n\t\t\tcumVol += v;\n\t\t\tcumPv2 += tp * tp * v;\n\t\t\tdouble vwap = cumPv / cumVol;\n\t\t\tdouble variance = Math.Max(0.0, (cumPv2 / cumVol) - (vwap * vwap));\n\t\t\tdouble sd = Math.Sqrt(variance);\n\t\t\tValues[0][0] = vwap;\n\t\t\tValues[1][0] = vwap + sd * Band1Mult;\n\t\t\tValues[2][0] = vwap - sd * Band1Mult;\n\t\t\tValues[3][0] = vwap + sd * Band2Mult;\n\t\t\tValues[4][0] = vwap - sd * Band2Mult;\n".into();
            p.properties = format!(
                "{}{}",
                double_prop("Band1Mult", "Multiplicador banda 1", "0.1", 1),
                double_prop("Band2Mult", "Multiplicador banda 2", "0.2", 2)
            );
            set_params(&mut p, &[("double", "Band1Mult", "band1Mult"), ("double", "Band2Mult", "band2Mult")]);
        }
        Formula::SuperTrend { atr_period, mult } => {
            p.fields = "\t\tprivate Series<double> upperBand;\n\t\tprivate Series<double> lowerBand;\n\t\tprivate Series<int> trendDir;\n".into();
            p.defaults = format!(
                "\t\t\t\tAtrPeriod = {atr_period};\n\t\t\t\tMultiplier = {mult};\n\t\t\t\tAddPlot(new Stroke(Brushes.ForestGreen, 2), PlotStyle.Line, \"SuperTrend\");\n"
            );
            p.data_loaded = "\t\t\t\tupperBand = new Series<double>(this);\n\t\t\t\tlowerBand = new Series<double>(this);\n\t\t\t\ttrendDir = new Series<int>(this);\n".into();
            p.on_bar_update = "\t\t\tif (CurrentBar < AtrPeriod + 1) { trendDir[0] = 1; return; }\n\t\t\tdouble hl2 = (High[0] + Low[0]) * 0.5;\n\t\t\tdouble atr = ATR(AtrPeriod)[0];\n\t\t\tdouble basicUpper = hl2 + Multiplier * atr;\n\t\t\tdouble basicLower = hl2 - Multiplier * atr;\n\t\t\tupperBand[0] = (basicUpper < upperBand[1] || Close[1] > upperBand[1]) ? basicUpper : upperBand[1];\n\t\t\tlowerBand[0] = (basicLower > lowerBand[1] || Close[1] < lowerBand[1]) ? basicLower : lowerBand[1];\n\t\t\tint prevDir = trendDir[1] == 0 ? 1 : trendDir[1];\n\t\t\tif (prevDir == 1 && Close[0] < lowerBand[0]) trendDir[0] = -1;\n\t\t\telse if (prevDir == -1 && Close[0] > upperBand[0]) trendDir[0] = 1;\n\t\t\telse trendDir[0] = prevDir;\n\t\t\tValues[0][0] = trendDir[0] == 1 ? lowerBand[0] : upperBand[0];\n\t\t\tPlotBrushes[0][0] = trendDir[0] == 1 ? Brushes.ForestGreen : Brushes.Crimson;\n".into();
            p.properties = format!(
                "{}{}",
                int_prop("AtrPeriod", "Periodo ATR", 2, 1),
                double_prop("Multiplier", "Multiplicador ATR", "0.5", 2)
            );
            set_params(&mut p, &[("int", "AtrPeriod", "atrPeriod"), ("double", "Multiplier", "multiplier")]);
        }
        Formula::HullSlope { period } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tAddPlot(new Stroke(Brushes.ForestGreen, 2), PlotStyle.Line, \"HMA\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period + 2) return;\n\t\t\tdouble val = HMA(Period)[0];\n\t\t\tdouble prev = HMA(Period)[1];\n\t\t\tValues[0][0] = val;\n\t\t\tPlotBrushes[0][0] = val >= prev ? Brushes.ForestGreen : Brushes.Crimson;\n".into();
            p.properties = int_prop("Period", "Periodo HMA", 4, 1);
            set_params(&mut p, &[("int", "Period", "period")]);
        }
        Formula::KamaTrend { er_period, fast, slow } => {
            p.fields = "\t\tprivate Series<double> kama;\n".into();
            p.defaults = format!("\t\t\t\tErPeriod = {er_period};\n\t\t\t\tFastPeriod = {fast};\n\t\t\t\tSlowPeriod = {slow};\n\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, \"KAMA\");\n");
            p.data_loaded = "\t\t\t\tkama = new Series<double>(this);\n".into();
            p.on_bar_update = "\t\t\tif (CurrentBar < ErPeriod + 1) { kama[0] = Close[0]; Values[0][0] = Close[0]; return; }\n\t\t\tdouble change = Math.Abs(Close[0] - Close[ErPeriod]);\n\t\t\tdouble volatility = 0.0;\n\t\t\tfor (int i = 0; i < ErPeriod; i++) volatility += Math.Abs(Close[i] - Close[i + 1]);\n\t\t\tdouble er = volatility > 1e-9 ? change / volatility : 0.0;\n\t\t\tdouble fastSc = 2.0 / (FastPeriod + 1.0);\n\t\t\tdouble slowSc = 2.0 / (SlowPeriod + 1.0);\n\t\t\tdouble sc = Math.Pow(er * (fastSc - slowSc) + slowSc, 2.0);\n\t\t\tkama[0] = kama[1] + sc * (Close[0] - kama[1]);\n\t\t\tValues[0][0] = kama[0];\n\t\t\tPlotBrushes[0][0] = kama[0] >= kama[1] ? Brushes.ForestGreen : Brushes.Crimson;\n".into();
            p.properties = format!(
                "{}{}{}",
                int_prop("ErPeriod", "Periodo eficiencia", 2, 1),
                int_prop("FastPeriod", "Constante rapida", 2, 2),
                int_prop("SlowPeriod", "Constante lenta", 5, 3)
            );
            set_params(&mut p, &[("int", "ErPeriod", "erPeriod"), ("int", "FastPeriod", "fastPeriod"), ("int", "SlowPeriod", "slowPeriod")]);
        }
        Formula::DualMaCross { ma_type, fast, slow } => {
            p.defaults = format!(
                "\t\t\t\tFastPeriod = {fast};\n\t\t\t\tSlowPeriod = {slow};\n\t\t\t\tAddPlot(Brushes.ForestGreen, \"{ma_type} Rapida\");\n\t\t\t\tAddPlot(Brushes.Crimson, \"{ma_type} Lenta\");\n"
            );
            p.on_bar_update = format!(
                "\t\t\tif (CurrentBar < SlowPeriod + 2) return;\n\t\t\tdouble f = {ma_type}(FastPeriod)[0];\n\t\t\tdouble s = {ma_type}(SlowPeriod)[0];\n\t\t\tValues[0][0] = f;\n\t\t\tValues[1][0] = s;\n\t\t\tif (CrossAbove({ma_type}(FastPeriod), {ma_type}(SlowPeriod), 1))\n\t\t\t\tDraw.ArrowUp(this, \"Up\" + CurrentBar, false, 0, Low[0] - TickSize * 4, Brushes.ForestGreen);\n\t\t\telse if (CrossBelow({ma_type}(FastPeriod), {ma_type}(SlowPeriod), 1))\n\t\t\t\tDraw.ArrowDown(this, \"Dn\" + CurrentBar, false, 0, High[0] + TickSize * 4, Brushes.Crimson);\n"
            );
            p.properties = format!(
                "{}{}",
                int_prop("FastPeriod", "Periodo rapido", 2, 1),
                int_prop("SlowPeriod", "Periodo lento", 3, 2)
            );
            set_params(&mut p, &[("int", "FastPeriod", "fastPeriod"), ("int", "SlowPeriod", "slowPeriod")]);
        }
        Formula::SingleMaSlope { ma_type, period } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, \"{ma_type}\");\n");
            p.on_bar_update = format!("\t\t\tif (CurrentBar < Period + 2) return;\n\t\t\tdouble cur = {ma_type}(Period)[0];\n\t\t\tdouble prev = {ma_type}(Period)[1];\n\t\t\tValues[0][0] = cur;\n\t\t\tPlotBrushes[0][0] = cur >= prev ? Brushes.ForestGreen : Brushes.Crimson;\n");
            p.properties = int_prop("Period", "Periodo", 2, 1);
            set_params(&mut p, &[("int", "Period", "period")]);
        }
        Formula::WmaCloud { fast, slow } => {
            p.defaults = format!("\t\t\t\tFastPeriod = {fast};\n\t\t\t\tSlowPeriod = {slow};\n\t\t\t\tAddPlot(Brushes.DodgerBlue, \"WMA Rapida\");\n\t\t\t\tAddPlot(Brushes.DarkSlateGray, \"WMA Lenta\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < SlowPeriod) return;\n\t\t\tValues[0][0] = WMA(FastPeriod)[0];\n\t\t\tValues[1][0] = WMA(SlowPeriod)[0];\n".into();
            p.properties = format!("{}{}", int_prop("FastPeriod", "WMA rapida", 2, 1), int_prop("SlowPeriod", "WMA lenta", 3, 2));
            set_params(&mut p, &[("int", "FastPeriod", "fastPeriod"), ("int", "SlowPeriod", "slowPeriod")]);
        }
        Formula::LinRegChannel { period, std_mult } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tMultiplier = {std_mult};\n\t\t\t\tAddPlot(Brushes.Black, \"LinReg\");\n\t\t\t\tAddPlot(Brushes.SteelBlue, \"Upper\");\n\t\t\t\tAddPlot(Brushes.SteelBlue, \"Lower\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble mid = LinReg(Period)[0];\n\t\t\tdouble sd = StdDev(Period)[0];\n\t\t\tValues[0][0] = mid;\n\t\t\tValues[1][0] = mid + sd * Multiplier;\n\t\t\tValues[2][0] = mid - sd * Multiplier;\n".into();
            p.properties = format!("{}{}", int_prop("Period", "Periodo regresion", 5, 1), double_prop("Multiplier", "Desviaciones", "0.5", 2));
            set_params(&mut p, &[("int", "Period", "period"), ("double", "Multiplier", "multiplier")]);
        }
        Formula::Ichimoku { tenkan, kijun, senkou_b } => {
            p.defaults = format!("\t\t\t\tTenkanPeriod = {tenkan};\n\t\t\t\tKijunPeriod = {kijun};\n\t\t\t\tSenkouBPeriod = {senkou_b};\n\t\t\t\tAddPlot(Brushes.Crimson, \"Tenkan\");\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"Kijun\");\n\t\t\t\tAddPlot(Brushes.ForestGreen, \"SpanA\");\n\t\t\t\tAddPlot(Brushes.DarkOrange, \"SpanB\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < SenkouBPeriod) return;\n\t\t\tdouble t = (MAX(High, TenkanPeriod)[0] + MIN(Low, TenkanPeriod)[0]) * 0.5;\n\t\t\tdouble k = (MAX(High, KijunPeriod)[0] + MIN(Low, KijunPeriod)[0]) * 0.5;\n\t\t\tdouble sb = (MAX(High, SenkouBPeriod)[0] + MIN(Low, SenkouBPeriod)[0]) * 0.5;\n\t\t\tValues[0][0] = t;\n\t\t\tValues[1][0] = k;\n\t\t\tValues[2][0] = (t + k) * 0.5;\n\t\t\tValues[3][0] = sb;\n".into();
            p.properties = format!("{}{}{}", int_prop("TenkanPeriod", "Tenkan", 2, 1), int_prop("KijunPeriod", "Kijun", 5, 2), int_prop("SenkouBPeriod", "Senkou B", 10, 3));
            set_params(&mut p, &[("int", "TenkanPeriod", "tenkanPeriod"), ("int", "KijunPeriod", "kijunPeriod"), ("int", "SenkouBPeriod", "senkouBPeriod")]);
        }
        Formula::Alligator { jaw, teeth, lips } => {
            p.fields = "\t\tprivate Series<double> jawS;\n\t\tprivate Series<double> teethS;\n\t\tprivate Series<double> lipsS;\n".into();
            p.defaults = format!("\t\t\t\tJawPeriod = {jaw};\n\t\t\t\tTeethPeriod = {teeth};\n\t\t\t\tLipsPeriod = {lips};\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"Jaw\");\n\t\t\t\tAddPlot(Brushes.Crimson, \"Teeth\");\n\t\t\t\tAddPlot(Brushes.ForestGreen, \"Lips\");\n");
            p.data_loaded = "\t\t\t\tjawS = new Series<double>(this);\n\t\t\t\tteethS = new Series<double>(this);\n\t\t\t\tlipsS = new Series<double>(this);\n".into();
            p.on_bar_update = "\t\t\tdouble mp = (High[0] + Low[0]) * 0.5;\n\t\t\tif (CurrentBar == 0) { jawS[0] = mp; teethS[0] = mp; lipsS[0] = mp; }\n\t\t\telse\n\t\t\t{\n\t\t\t\tjawS[0] = (jawS[1] * (JawPeriod - 1) + mp) / JawPeriod;\n\t\t\t\tteethS[0] = (teethS[1] * (TeethPeriod - 1) + mp) / TeethPeriod;\n\t\t\t\tlipsS[0] = (lipsS[1] * (LipsPeriod - 1) + mp) / LipsPeriod;\n\t\t\t}\n\t\t\tValues[0][0] = jawS[0];\n\t\t\tValues[1][0] = teethS[0];\n\t\t\tValues[2][0] = lipsS[0];\n".into();
            p.properties = format!("{}{}{}", int_prop("JawPeriod", "Jaw", 5, 1), int_prop("TeethPeriod", "Teeth", 3, 2), int_prop("LipsPeriod", "Lips", 2, 3));
            set_params(&mut p, &[("int", "JawPeriod", "jawPeriod"), ("int", "TeethPeriod", "teethPeriod"), ("int", "LipsPeriod", "lipsPeriod")]);
        }
        Formula::ParabolicSar { accel, accel_max, accel_step } => {
            p.defaults = format!("\t\t\t\tAccel = {accel};\n\t\t\t\tAccelMax = {accel_max};\n\t\t\t\tAccelStep = {accel_step};\n\t\t\t\tAddPlot(new Stroke(Brushes.DarkOrange, 2), PlotStyle.Dot, \"PSAR\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < 5) return;\n\t\t\tdouble psar = ParabolicSAR(Accel, AccelMax, AccelStep)[0];\n\t\t\tValues[0][0] = psar;\n\t\t\tPlotBrushes[0][0] = psar < Close[0] ? Brushes.ForestGreen : Brushes.Crimson;\n".into();
            p.properties = format!("{}{}{}", double_prop("Accel", "Aceleracion", "0.005", 1), double_prop("AccelMax", "Aceleracion maxima", "0.05", 2), double_prop("AccelStep", "Paso", "0.005", 3));
            set_params(&mut p, &[("double", "Accel", "accel"), ("double", "AccelMax", "accelMax"), ("double", "AccelStep", "accelStep")]);
        }
        Formula::AdxDirectional { period, trend_level } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tTrendLevel = {trend_level};\n\t\t\t\tAddPlot(new Stroke(Brushes.Black, 2), PlotStyle.Line, \"ADX\");\n\t\t\t\tAddPlot(Brushes.ForestGreen, \"DI+\");\n\t\t\t\tAddPlot(Brushes.Crimson, \"DI-\");\n\t\t\t\tAddLine(Brushes.Gray, {trend_level}, \"Nivel Tendencia\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period * 2) return;\n\t\t\tValues[0][0] = ADX(Period)[0];\n\t\t\tValues[1][0] = DM(Period).DiPlus[0];\n\t\t\tValues[2][0] = DM(Period).DiMinus[0];\n".into();
            p.properties = format!("{}{}", int_prop("Period", "Periodo ADX", 2, 1), int_prop("TrendLevel", "Nivel tendencia", 5, 2));
            set_params(&mut p, &[("int", "Period", "period"), ("int", "TrendLevel", "trendLevel")]);
        }
        Formula::McGinleyDynamic { period } => {
            p.fields = "\t\tprivate Series<double> md;\n".into();
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tAddPlot(new Stroke(Brushes.MidnightBlue, 2), PlotStyle.Line, \"McGinley\");\n");
            p.data_loaded = "\t\t\t\tmd = new Series<double>(this);\n".into();
            p.on_bar_update = "\t\t\tif (CurrentBar == 0) { md[0] = Close[0]; Values[0][0] = Close[0]; return; }\n\t\t\tdouble prev = md[1] > 1e-9 ? md[1] : Close[0];\n\t\t\tdouble ratio = Close[0] / prev;\n\t\t\tdouble denom = Math.Max(1e-6, Period * Math.Pow(ratio, 4.0));\n\t\t\tmd[0] = prev + (Close[0] - prev) / denom;\n\t\t\tValues[0][0] = md[0];\n".into();
            p.properties = int_prop("Period", "Periodo McGinley", 2, 1);
            set_params(&mut p, &[("int", "Period", "period")]);
        }
        Formula::AlmaTrend { period, offset, sigma } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tOffset = {offset};\n\t\t\t\tSigma = {sigma};\n\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, \"ALMA\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble m = Offset * (Period - 1);\n\t\t\tdouble s = Period / Math.Max(0.1, Sigma);\n\t\t\tdouble norm = 0.0, sum = 0.0;\n\t\t\tfor (int i = 0; i < Period; i++)\n\t\t\t{\n\t\t\t\tdouble w = Math.Exp(-Math.Pow(i - m, 2.0) / (2.0 * s * s));\n\t\t\t\tnorm += w;\n\t\t\t\tsum += Close[Period - 1 - i] * w;\n\t\t\t}\n\t\t\tValues[0][0] = norm > 1e-9 ? sum / norm : Close[0];\n".into();
            p.properties = format!("{}{}{}", int_prop("Period", "Periodo ALMA", 3, 1), double_prop("Offset", "Offset", "0.05", 2), double_prop("Sigma", "Sigma", "0.5", 3));
            set_params(&mut p, &[("int", "Period", "period"), ("double", "Offset", "offset"), ("double", "Sigma", "sigma")]);
        }
        Formula::ZeroLagEma { period } => {
            p.fields = "\t\tprivate Series<double> zlemaSrc;\n".into();
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tAddPlot(new Stroke(Brushes.DarkCyan, 2), PlotStyle.Line, \"ZLEMA\");\n");
            p.data_loaded = "\t\t\t\tzlemaSrc = new Series<double>(this);\n".into();
            p.on_bar_update = "\t\t\tint lag = Math.Max(1, (Period - 1) / 2);\n\t\t\tif (CurrentBar < lag) { zlemaSrc[0] = Close[0]; return; }\n\t\t\tzlemaSrc[0] = Close[0] + (Close[0] - Close[lag]);\n\t\t\tValues[0][0] = EMA(zlemaSrc, Period)[0];\n".into();
            p.properties = int_prop("Period", "Periodo ZLEMA", 3, 1);
            set_params(&mut p, &[("int", "Period", "period")]);
        }
        Formula::SmmaRibbon { fast, slow } => {
            p.fields = "\t\tprivate Series<double> fastS;\n\t\tprivate Series<double> slowS;\n".into();
            p.defaults = format!("\t\t\t\tFastPeriod = {fast};\n\t\t\t\tSlowPeriod = {slow};\n\t\t\t\tAddPlot(Brushes.ForestGreen, \"SMMA Rapida\");\n\t\t\t\tAddPlot(Brushes.Crimson, \"SMMA Lenta\");\n");
            p.data_loaded = "\t\t\t\tfastS = new Series<double>(this);\n\t\t\t\tslowS = new Series<double>(this);\n".into();
            p.on_bar_update = "\t\t\tif (CurrentBar == 0) { fastS[0] = Close[0]; slowS[0] = Close[0]; }\n\t\t\telse\n\t\t\t{\n\t\t\t\tfastS[0] = (fastS[1] * (FastPeriod - 1) + Close[0]) / FastPeriod;\n\t\t\t\tslowS[0] = (slowS[1] * (SlowPeriod - 1) + Close[0]) / SlowPeriod;\n\t\t\t}\n\t\t\tValues[0][0] = fastS[0];\n\t\t\tValues[1][0] = slowS[0];\n".into();
            p.properties = format!("{}{}", int_prop("FastPeriod", "SMMA rapida", 2, 1), int_prop("SlowPeriod", "SMMA lenta", 5, 2));
            set_params(&mut p, &[("int", "FastPeriod", "fastPeriod"), ("int", "SlowPeriod", "slowPeriod")]);
        }
        Formula::GuppySpread { fast, slow } => {
            p.defaults = format!("\t\t\t\tFastPeriod = {fast};\n\t\t\t\tSlowPeriod = {slow};\n\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, \"GuppySpread\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Cero\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < SlowPeriod + 15) return;\n\t\t\tdouble shortAvg = (EMA(FastPeriod)[0] + EMA(FastPeriod + 3)[0] + EMA(FastPeriod + 6)[0]) / 3.0;\n\t\t\tdouble longAvg = (EMA(SlowPeriod)[0] + EMA(SlowPeriod + 5)[0] + EMA(SlowPeriod + 10)[0]) / 3.0;\n\t\t\tdouble diff = shortAvg - longAvg;\n\t\t\tValues[0][0] = diff;\n\t\t\tPlotBrushes[0][0] = diff >= 0 ? Brushes.ForestGreen : Brushes.Crimson;\n".into();
            p.properties = format!("{}{}", int_prop("FastPeriod", "Base rapida", 3, 1), int_prop("SlowPeriod", "Base lenta", 15, 2));
            set_params(&mut p, &[("int", "FastPeriod", "fastPeriod"), ("int", "SlowPeriod", "slowPeriod")]);
        }
        Formula::TrendScore { lookback } => {
            p.defaults = format!("\t\t\t\tLookback = {lookback};\n\t\t\t\tAddPlot(new Stroke(Brushes.Black, 2), PlotStyle.Bar, \"Score\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Neutral\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Lookback) return;\n\t\t\tint score = 0;\n\t\t\tfor (int i = 1; i <= Lookback; i++) score += Close[0] >= Close[i] ? 1 : -1;\n\t\t\tValues[0][0] = score;\n\t\t\tPlotBrushes[0][0] = score >= 0 ? Brushes.ForestGreen : Brushes.Crimson;\n".into();
            p.properties = int_prop("Lookback", "Barras evaluadas", 3, 1);
            set_params(&mut p, &[("int", "Lookback", "lookback")]);
        }
        Formula::MaAngle { period, lookback } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tLookback = {lookback};\n\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, \"PendienteATR\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Cero\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period + Lookback + 2) return;\n\t\t\tdouble atr = Math.Max(TickSize, ATR(Period)[0]);\n\t\t\tdouble slope = (EMA(Period)[0] - EMA(Period)[Lookback]) / (atr * Lookback);\n\t\t\tValues[0][0] = slope;\n\t\t\tPlotBrushes[0][0] = slope >= 0 ? Brushes.ForestGreen : Brushes.Crimson;\n".into();
            p.properties = format!("{}{}", int_prop("Period", "Periodo EMA/ATR", 5, 1), int_prop("Lookback", "Ventana pendiente", 1, 2));
            set_params(&mut p, &[("int", "Period", "period"), ("int", "Lookback", "lookback")]);
        }

        // ======================= 2. MOMENTUM =======================
        Formula::RsiZones { period, ob, os } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tOverbought = {ob};\n\t\t\t\tOversold = {os};\n\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, \"RSI\");\n\t\t\t\tAddLine(Brushes.Crimson, {ob}, \"Sobrecompra\");\n\t\t\t\tAddLine(Brushes.Gray, 50, \"Medio\");\n\t\t\t\tAddLine(Brushes.ForestGreen, {os}, \"Sobreventa\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble val = RSI(Period, 3)[0];\n\t\t\tValues[0][0] = val;\n\t\t\tPlotBrushes[0][0] = val >= Overbought ? Brushes.Crimson : (val <= Oversold ? Brushes.ForestGreen : Brushes.RoyalBlue);\n".into();
            p.properties = format!("{}{}{}", int_prop("Period", "Periodo RSI", 2, 1), double_prop("Overbought", "Sobrecompra", "50", 2), double_prop("Oversold", "Sobreventa", "1", 3));
            set_params(&mut p, &[("int", "Period", "period"), ("double", "Overbought", "overbought"), ("double", "Oversold", "oversold")]);
        }
        Formula::StochRsi { rsi_period, stoch_period, smooth_k } => {
            p.fields = "\t\tprivate Series<double> rawK;\n".into();
            p.defaults = format!("\t\t\t\tRsiPeriod = {rsi_period};\n\t\t\t\tStochPeriod = {stoch_period};\n\t\t\t\tSmoothK = {smooth_k};\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"StochRSI K\");\n\t\t\t\tAddPlot(Brushes.DarkOrange, \"StochRSI D\");\n\t\t\t\tAddLine(Brushes.Crimson, 80, \"80\");\n\t\t\t\tAddLine(Brushes.ForestGreen, 20, \"20\");\n");
            p.data_loaded = "\t\t\t\trawK = new Series<double>(this);\n".into();
            p.on_bar_update = "\t\t\tif (CurrentBar < RsiPeriod + StochPeriod) return;\n\t\t\tvar rsi = RSI(RsiPeriod, 1);\n\t\t\tdouble hi = MAX(rsi, StochPeriod)[0];\n\t\t\tdouble lo = MIN(rsi, StochPeriod)[0];\n\t\t\tdouble denom = hi - lo;\n\t\t\trawK[0] = denom > 1e-9 ? ((rsi[0] - lo) / denom) * 100.0 : 50.0;\n\t\t\tdouble k = SMA(rawK, SmoothK)[0];\n\t\t\tValues[0][0] = k;\n\t\t\tValues[1][0] = SMA(Values[0], 3)[0];\n".into();
            p.properties = format!("{}{}{}", int_prop("RsiPeriod", "Periodo RSI", 2, 1), int_prop("StochPeriod", "Periodo Estocastico", 2, 2), int_prop("SmoothK", "Suavizado K", 1, 3));
            set_params(&mut p, &[("int", "RsiPeriod", "rsiPeriod"), ("int", "StochPeriod", "stochPeriod"), ("int", "SmoothK", "smoothK")]);
        }
        Formula::MacdHistogram { fast, slow, signal } => {
            p.defaults = format!("\t\t\t\tFast = {fast};\n\t\t\t\tSlow = {slow};\n\t\t\t\tSmooth = {signal};\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"MACD\");\n\t\t\t\tAddPlot(Brushes.DarkOrange, \"Signal\");\n\t\t\t\tAddPlot(new Stroke(Brushes.ForestGreen, 2), PlotStyle.Bar, \"Hist\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Cero\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Slow + Smooth) return;\n\t\t\tvar m = MACD(Fast, Slow, Smooth);\n\t\t\tValues[0][0] = m.Default[0];\n\t\t\tValues[1][0] = m.Avg[0];\n\t\t\tValues[2][0] = m.Diff[0];\n\t\t\tPlotBrushes[2][0] = m.Diff[0] >= 0 ? Brushes.ForestGreen : Brushes.Crimson;\n".into();
            p.properties = format!("{}{}{}", int_prop("Fast", "Rapida", 2, 1), int_prop("Slow", "Lenta", 5, 2), int_prop("Smooth", "Senal", 2, 3));
            set_params(&mut p, &[("int", "Fast", "fast"), ("int", "Slow", "slow"), ("int", "Smooth", "smooth")]);
        }
        Formula::CciLevels { period, band } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tBand = {band};\n\t\t\t\tAddPlot(new Stroke(Brushes.MidnightBlue, 2), PlotStyle.Line, \"CCI\");\n\t\t\t\tAddLine(Brushes.Crimson, {band}, \"+Band\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Cero\");\n\t\t\t\tAddLine(Brushes.ForestGreen, -{band}, \"-Band\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble c = CCI(Period)[0];\n\t\t\tValues[0][0] = c;\n\t\t\tPlotBrushes[0][0] = c >= Band ? Brushes.ForestGreen : (c <= -Band ? Brushes.Crimson : Brushes.MidnightBlue);\n".into();
            p.properties = format!("{}{}", int_prop("Period", "Periodo CCI", 2, 1), double_prop("Band", "Nivel banda", "10", 2));
            set_params(&mut p, &[("int", "Period", "period"), ("double", "Band", "band")]);
        }
        Formula::WilliamsR { period } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"WilliamsR\");\n\t\t\t\tAddLine(Brushes.Crimson, -20, \"-20\");\n\t\t\t\tAddLine(Brushes.ForestGreen, -80, \"-80\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tValues[0][0] = WilliamsR(Period)[0];\n".into();
            p.properties = int_prop("Period", "Periodo", 2, 1);
            set_params(&mut p, &[("int", "Period", "period")]);
        }
        Formula::MfiFlow { period } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tAddPlot(new Stroke(Brushes.DarkCyan, 2), PlotStyle.Line, \"MFI\");\n\t\t\t\tAddLine(Brushes.Crimson, 80, \"80\");\n\t\t\t\tAddLine(Brushes.ForestGreen, 20, \"20\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tValues[0][0] = MFI(Period)[0];\n".into();
            p.properties = int_prop("Period", "Periodo MFI", 2, 1);
            set_params(&mut p, &[("int", "Period", "period")]);
        }
        Formula::RocImpulse { period } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, \"ROC%\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Cero\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble r = ROC(Period)[0];\n\t\t\tValues[0][0] = r;\n\t\t\tPlotBrushes[0][0] = r >= 0 ? Brushes.ForestGreen : Brushes.Crimson;\n".into();
            p.properties = int_prop("Period", "Periodo ROC", 1, 1);
            set_params(&mut p, &[("int", "Period", "period")]);
        }
        Formula::MomentumShift { period } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tAddPlot(Brushes.Black, \"Momentum\");\n\t\t\t\tAddPlot(Brushes.DarkOrange, \"Signal\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Cero\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period + 5) return;\n\t\t\tValues[0][0] = Momentum(Period)[0];\n\t\t\tValues[1][0] = EMA(Values[0], 5)[0];\n".into();
            p.properties = int_prop("Period", "Periodo", 1, 1);
            set_params(&mut p, &[("int", "Period", "period")]);
        }
        Formula::TrixSignal { period, signal } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tSignalPeriod = {signal};\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"TRIX\");\n\t\t\t\tAddPlot(Brushes.DarkOrange, \"Signal\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Cero\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period * 2) return;\n\t\t\tvar t = TRIX(Period, SignalPeriod);\n\t\t\tValues[0][0] = t.Default[0];\n\t\t\tValues[1][0] = t.Signal[0];\n".into();
            p.properties = format!("{}{}", int_prop("Period", "Periodo TRIX", 2, 1), int_prop("SignalPeriod", "Senal", 2, 2));
            set_params(&mut p, &[("int", "Period", "period"), ("int", "SignalPeriod", "signalPeriod")]);
        }
        Formula::AwesomeOsc { fast, slow } => {
            p.fields = "\t\tprivate Series<double> mp;\n".into();
            p.defaults = format!("\t\t\t\tFastPeriod = {fast};\n\t\t\t\tSlowPeriod = {slow};\n\t\t\t\tAddPlot(new Stroke(Brushes.ForestGreen, 2), PlotStyle.Bar, \"AO\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Cero\");\n");
            p.data_loaded = "\t\t\t\tmp = new Series<double>(this);\n".into();
            p.on_bar_update = "\t\t\tmp[0] = (High[0] + Low[0]) * 0.5;\n\t\t\tif (CurrentBar < SlowPeriod + 1) return;\n\t\t\tdouble ao = SMA(mp, FastPeriod)[0] - SMA(mp, SlowPeriod)[0];\n\t\t\tValues[0][0] = ao;\n\t\t\tPlotBrushes[0][0] = (CurrentBar > SlowPeriod + 1 && ao >= Values[0][1]) ? Brushes.ForestGreen : Brushes.Crimson;\n".into();
            p.properties = format!("{}{}", int_prop("FastPeriod", "Rapida", 2, 1), int_prop("SlowPeriod", "Lenta", 5, 2));
            set_params(&mut p, &[("int", "FastPeriod", "fastPeriod"), ("int", "SlowPeriod", "slowPeriod")]);
        }
        Formula::UltimateOsc { p1, p2, p3 } => {
            p.defaults = format!("\t\t\t\tFast = {p1};\n\t\t\t\tIntermediate = {p2};\n\t\t\t\tSlow = {p3};\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"UltimateOsc\");\n\t\t\t\tAddLine(Brushes.Crimson, 70, \"70\");\n\t\t\t\tAddLine(Brushes.ForestGreen, 30, \"30\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Slow + 2) return;\n\t\t\tValues[0][0] = UltimateOscillator(Fast, Intermediate, Slow)[0];\n".into();
            p.properties = format!("{}{}{}", int_prop("Fast", "Rapido", 2, 1), int_prop("Intermediate", "Medio", 4, 2), int_prop("Slow", "Lento", 8, 3));
            set_params(&mut p, &[("int", "Fast", "fast"), ("int", "Intermediate", "intermediate"), ("int", "Slow", "slow")]);
        }
        Formula::FisherTransform { period } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"Fisher\");\n\t\t\t\tAddPlot(Brushes.DarkOrange, \"Trigger\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Cero\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period + 2) return;\n\t\t\tdouble f = FisherTransform(Period)[0];\n\t\t\tValues[0][0] = f;\n\t\t\tValues[1][0] = FisherTransform(Period)[1];\n".into();
            p.properties = int_prop("Period", "Periodo Fisher", 2, 1);
            set_params(&mut p, &[("int", "Period", "period")]);
        }
        Formula::StochFast { k_period, d_period } => {
            p.defaults = format!("\t\t\t\tPeriodK = {k_period};\n\t\t\t\tPeriodD = {d_period};\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"%K\");\n\t\t\t\tAddPlot(Brushes.DarkOrange, \"%D\");\n\t\t\t\tAddLine(Brushes.Crimson, 80, \"80\");\n\t\t\t\tAddLine(Brushes.ForestGreen, 20, \"20\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < PeriodK + PeriodD) return;\n\t\t\tvar st = StochasticsFast(PeriodD, PeriodK);\n\t\t\tValues[0][0] = st.K[0];\n\t\t\tValues[1][0] = st.D[0];\n".into();
            p.properties = format!("{}{}", int_prop("PeriodK", "Periodo K", 2, 1), int_prop("PeriodD", "Periodo D", 1, 2));
            set_params(&mut p, &[("int", "PeriodK", "periodK"), ("int", "PeriodD", "periodD")]);
        }
        Formula::StochSlow { k_period, d_period, smooth } => {
            p.defaults = format!("\t\t\t\tPeriodK = {k_period};\n\t\t\t\tPeriodD = {d_period};\n\t\t\t\tSmooth = {smooth};\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"%K\");\n\t\t\t\tAddPlot(Brushes.DarkOrange, \"%D\");\n\t\t\t\tAddLine(Brushes.Crimson, 80, \"80\");\n\t\t\t\tAddLine(Brushes.ForestGreen, 20, \"20\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < PeriodK + PeriodD + Smooth) return;\n\t\t\tvar st = Stochastics(PeriodD, PeriodK, Smooth);\n\t\t\tValues[0][0] = st.K[0];\n\t\t\tValues[1][0] = st.D[0];\n".into();
            p.properties = format!("{}{}{}", int_prop("PeriodK", "Periodo K", 2, 1), int_prop("PeriodD", "Periodo D", 1, 2), int_prop("Smooth", "Suavizado", 1, 3));
            set_params(&mut p, &[("int", "PeriodK", "periodK"), ("int", "PeriodD", "periodD"), ("int", "Smooth", "smooth")]);
        }
        Formula::DetrendedPriceOsc { period } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"DPO\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Cero\");\n");
            p.on_bar_update = "\t\t\tint shift = (Period / 2) + 1;\n\t\t\tif (CurrentBar < Period + shift) return;\n\t\t\tValues[0][0] = Close[0] - SMA(Period)[shift];\n".into();
            p.properties = int_prop("Period", "Periodo DPO", 4, 1);
            set_params(&mut p, &[("int", "Period", "period")]);
        }
        Formula::ChandeMomentum { period } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, \"CMO\");\n\t\t\t\tAddLine(Brushes.Crimson, 50, \"+50\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"0\");\n\t\t\t\tAddLine(Brushes.ForestGreen, -50, \"-50\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period + 1) return;\n\t\t\tdouble up = 0.0, dn = 0.0;\n\t\t\tfor (int i = 0; i < Period; i++)\n\t\t\t{\n\t\t\t\tdouble d = Close[i] - Close[i + 1];\n\t\t\t\tif (d > 0) up += d; else dn += -d;\n\t\t\t}\n\t\t\tdouble sum = up + dn;\n\t\t\tValues[0][0] = sum > 1e-9 ? 100.0 * (up - dn) / sum : 0.0;\n".into();
            p.properties = int_prop("Period", "Periodo CMO", 2, 1);
            set_params(&mut p, &[("int", "Period", "period")]);
        }
        Formula::PpoSpread { fast, slow, signal } => {
            p.defaults = format!("\t\t\t\tFastPeriod = {fast};\n\t\t\t\tSlowPeriod = {slow};\n\t\t\t\tSignalPeriod = {signal};\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"PPO\");\n\t\t\t\tAddPlot(Brushes.DarkOrange, \"Signal\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Cero\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < SlowPeriod + SignalPeriod) return;\n\t\t\tdouble s = EMA(SlowPeriod)[0];\n\t\t\tdouble ppo = Math.Abs(s) > 1e-9 ? ((EMA(FastPeriod)[0] - s) / s) * 100.0 : 0.0;\n\t\t\tValues[0][0] = ppo;\n\t\t\tValues[1][0] = EMA(Values[0], SignalPeriod)[0];\n".into();
            p.properties = format!("{}{}{}", int_prop("FastPeriod", "Rapida", 2, 1), int_prop("SlowPeriod", "Lenta", 5, 2), int_prop("SignalPeriod", "Senal", 2, 3));
            set_params(&mut p, &[("int", "FastPeriod", "fastPeriod"), ("int", "SlowPeriod", "slowPeriod"), ("int", "SignalPeriod", "signalPeriod")]);
        }
        Formula::RelativeVigor { period } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tAddPlot(Brushes.ForestGreen, \"RVI\");\n\t\t\t\tAddPlot(Brushes.Crimson, \"Signal\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Cero\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period + 4) return;\n\t\t\tdouble num = 0.0, den = 0.0;\n\t\t\tfor (int i = 0; i < Period; i++) { num += (Close[i] - Open[i]); den += Math.Max(TickSize, High[i] - Low[i]); }\n\t\t\tValues[0][0] = den > 1e-9 ? num / den : 0.0;\n\t\t\tValues[1][0] = SMA(Values[0], 4)[0];\n".into();
            p.properties = int_prop("Period", "Periodo RVI", 2, 1);
            set_params(&mut p, &[("int", "Period", "period")]);
        }
        Formula::ElderRay { period } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tAddPlot(new Stroke(Brushes.ForestGreen, 2), PlotStyle.Bar, \"BullPower\");\n\t\t\t\tAddPlot(new Stroke(Brushes.Crimson, 2), PlotStyle.Bar, \"BearPower\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Cero\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble e = EMA(Period)[0];\n\t\t\tValues[0][0] = High[0] - e;\n\t\t\tValues[1][0] = Low[0] - e;\n".into();
            p.properties = int_prop("Period", "Periodo EMA", 2, 1);
            set_params(&mut p, &[("int", "Period", "period")]);
        }
        Formula::BalanceOfPower { smooth } => {
            p.defaults = format!("\t\t\t\tSmooth = {smooth};\n\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, \"BOP\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Cero\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Smooth) return;\n\t\t\tdouble v = BOP(Smooth)[0];\n\t\t\tValues[0][0] = v;\n\t\t\tPlotBrushes[0][0] = v >= 0 ? Brushes.ForestGreen : Brushes.Crimson;\n".into();
            p.properties = int_prop("Smooth", "Suavizado BOP", 1, 1);
            set_params(&mut p, &[("int", "Smooth", "smooth")]);
        }

        // ======================= 3. VOLATILITY =======================
        Formula::AtrRatio { fast, slow } => {
            p.defaults = format!("\t\t\t\tFastPeriod = {fast};\n\t\t\t\tSlowPeriod = {slow};\n\t\t\t\tAddPlot(new Stroke(Brushes.Black, 2), PlotStyle.Line, \"ATR Ratio\");\n\t\t\t\tAddLine(Brushes.Gray, 1.0, \"Normal\");\n\t\t\t\tAddLine(Brushes.DarkOrange, 1.5, \"Expansion\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < SlowPeriod + 1) return;\n\t\t\tdouble baseAtr = Math.Max(TickSize, ATR(SlowPeriod)[0]);\n\t\t\tValues[0][0] = ATR(FastPeriod)[0] / baseAtr;\n".into();
            p.properties = format!("{}{}", int_prop("FastPeriod", "ATR rapido", 2, 1), int_prop("SlowPeriod", "ATR base", 5, 2));
            set_params(&mut p, &[("int", "FastPeriod", "fastPeriod"), ("int", "SlowPeriod", "slowPeriod")]);
        }
        Formula::BollingerWidth { period, mult } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tMultiplier = {mult};\n\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, \"BBWidth%\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tvar bb = Bollinger(Multiplier, Period);\n\t\t\tdouble mid = Math.Max(1e-9, Math.Abs(bb.Middle[0]));\n\t\t\tValues[0][0] = ((bb.Upper[0] - bb.Lower[0]) / mid) * 100.0;\n".into();
            p.properties = format!("{}{}", int_prop("Period", "Periodo", 3, 1), double_prop("Multiplier", "Desviaciones", "0.5", 2));
            set_params(&mut p, &[("int", "Period", "period"), ("double", "Multiplier", "multiplier")]);
        }
        Formula::KeltnerChannels { period, mult } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tMultiplier = {mult};\n\t\t\t\tAddPlot(Brushes.Black, \"Mid\");\n\t\t\t\tAddPlot(Brushes.SteelBlue, \"Upper\");\n\t\t\t\tAddPlot(Brushes.SteelBlue, \"Lower\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble mid = EMA(Period)[0];\n\t\t\tdouble offset = ATR(Period)[0] * Multiplier;\n\t\t\tValues[0][0] = mid;\n\t\t\tValues[1][0] = mid + offset;\n\t\t\tValues[2][0] = mid - offset;\n".into();
            p.properties = format!("{}{}", int_prop("Period", "Periodo EMA/ATR", 3, 1), double_prop("Multiplier", "Multiplicador ATR", "0.5", 2));
            set_params(&mut p, &[("int", "Period", "period"), ("double", "Multiplier", "multiplier")]);
        }
        Formula::DonchianBreakout { period } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tAddPlot(Brushes.ForestGreen, \"Upper\");\n\t\t\t\tAddPlot(Brushes.Gray, \"Mid\");\n\t\t\t\tAddPlot(Brushes.Crimson, \"Lower\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble hi = MAX(High, Period)[0];\n\t\t\tdouble lo = MIN(Low, Period)[0];\n\t\t\tValues[0][0] = hi;\n\t\t\tValues[1][0] = (hi + lo) * 0.5;\n\t\t\tValues[2][0] = lo;\n".into();
            p.properties = int_prop("Period", "Periodo Donchian", 2, 1);
            set_params(&mut p, &[("int", "Period", "period")]);
        }
        Formula::TtmSqueeze { period, bb_mult, kc_mult } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tBbMult = {bb_mult};\n\t\t\t\tKcMult = {kc_mult};\n\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, \"Momentum\");\n\t\t\t\tAddPlot(new Stroke(Brushes.Crimson, 3), PlotStyle.Dot, \"Squeeze\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Cero\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble bbHalf = StdDev(Period)[0] * BbMult;\n\t\t\tdouble kcHalf = ATR(Period)[0] * KcMult;\n\t\t\tbool squeeze = bbHalf < kcHalf;\n\t\t\tdouble mid = ((MAX(High, Period)[0] + MIN(Low, Period)[0]) * 0.5 + SMA(Period)[0]) * 0.5;\n\t\t\tdouble mom = Close[0] - mid;\n\t\t\tValues[0][0] = mom;\n\t\t\tPlotBrushes[0][0] = mom >= 0 ? Brushes.ForestGreen : Brushes.Crimson;\n\t\t\tValues[1][0] = 0;\n\t\t\tPlotBrushes[1][0] = squeeze ? Brushes.Crimson : Brushes.ForestGreen;\n".into();
            p.properties = format!("{}{}{}", int_prop("Period", "Periodo", 5, 1), double_prop("BbMult", "BB mult", "0.5", 2), double_prop("KcMult", "Keltner mult", "0.5", 3));
            set_params(&mut p, &[("int", "Period", "period"), ("double", "BbMult", "bbMult"), ("double", "KcMult", "kcMult")]);
        }
        Formula::NatrPercent { period } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tAddPlot(Brushes.DarkSlateBlue, \"NATR%\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period || Math.Abs(Close[0]) < 1e-9) return;\n\t\t\tValues[0][0] = (ATR(Period)[0] / Close[0]) * 100.0;\n".into();
            p.properties = int_prop("Period", "Periodo ATR", 2, 1);
            set_params(&mut p, &[("int", "Period", "period")]);
        }
        Formula::StdDevChannel { period, mult } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tMultiplier = {mult};\n\t\t\t\tAddPlot(Brushes.Black, \"SMA\");\n\t\t\t\tAddPlot(Brushes.DarkOrange, \"Upper\");\n\t\t\t\tAddPlot(Brushes.DarkOrange, \"Lower\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble m = SMA(Period)[0];\n\t\t\tdouble sd = StdDev(Period)[0] * Multiplier;\n\t\t\tValues[0][0] = m;\n\t\t\tValues[1][0] = m + sd;\n\t\t\tValues[2][0] = m - sd;\n".into();
            p.properties = format!("{}{}", int_prop("Period", "Periodo", 2, 1), double_prop("Multiplier", "Sigma", "0.5", 2));
            set_params(&mut p, &[("int", "Period", "period"), ("double", "Multiplier", "multiplier")]);
        }
        Formula::ChaikinVolatility { ema_period, roc_period } => {
            p.fields = "\t\tprivate Series<double> hlRange;\n".into();
            p.defaults = format!("\t\t\t\tEmaPeriod = {ema_period};\n\t\t\t\tRocPeriod = {roc_period};\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"ChaikinVol\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Cero\");\n");
            p.data_loaded = "\t\t\t\thlRange = new Series<double>(this);\n".into();
            p.on_bar_update = "\t\t\thlRange[0] = High[0] - Low[0];\n\t\t\tif (CurrentBar < EmaPeriod + RocPeriod + 1) return;\n\t\t\tdouble now = EMA(hlRange, EmaPeriod)[0];\n\t\t\tdouble past = EMA(hlRange, EmaPeriod)[RocPeriod];\n\t\t\tValues[0][0] = past > 1e-9 ? ((now - past) / past) * 100.0 : 0.0;\n".into();
            p.properties = format!("{}{}", int_prop("EmaPeriod", "EMA rango", 2, 1), int_prop("RocPeriod", "Ventana ROC", 2, 2));
            set_params(&mut p, &[("int", "EmaPeriod", "emaPeriod"), ("int", "RocPeriod", "rocPeriod")]);
        }
        Formula::TrueRangeSpike { period, mult } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tMultiplier = {mult};\n\t\t\t\tAddPlot(new Stroke(Brushes.SteelBlue, 2), PlotStyle.Bar, \"TR/ATR\");\n\t\t\t\tAddLine(Brushes.Crimson, {mult}, \"Umbral\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period + 1) return;\n\t\t\tdouble tr = Math.Max(High[0] - Low[0], Math.Max(Math.Abs(High[0] - Close[1]), Math.Abs(Low[0] - Close[1])));\n\t\t\tdouble ratio = tr / Math.Max(TickSize, ATR(Period)[0]);\n\t\t\tValues[0][0] = ratio;\n\t\t\tPlotBrushes[0][0] = ratio >= Multiplier ? Brushes.Crimson : Brushes.SteelBlue;\n".into();
            p.properties = format!("{}{}", int_prop("Period", "Periodo ATR", 2, 1), double_prop("Multiplier", "Umbral", "1.0", 2));
            set_params(&mut p, &[("int", "Period", "period"), ("double", "Multiplier", "multiplier")]);
        }
        Formula::UlcerIndex { period } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tAddPlot(Brushes.Crimson, \"UlcerIndex\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble sumSq = 0.0;\n\t\t\tfor (int i = 0; i < Period; i++)\n\t\t\t{\n\t\t\t\tdouble maxC = Close[i];\n\t\t\t\tfor (int j = i; j < Period; j++) if (Close[j] > maxC) maxC = Close[j];\n\t\t\t\tdouble dd = maxC > 1e-9 ? ((Close[i] - maxC) / maxC) * 100.0 : 0.0;\n\t\t\t\tsumSq += dd * dd;\n\t\t\t}\n\t\t\tValues[0][0] = Math.Sqrt(sumSq / Period);\n".into();
            p.properties = int_prop("Period", "Periodo Ulcer", 3, 1);
            set_params(&mut p, &[("int", "Period", "period")]);
        }
        Formula::HistoricalVol { period } => {
            p.fields = "\t\tprivate Series<double> logRet;\n".into();
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tAddPlot(Brushes.DarkSlateBlue, \"HV%\");\n");
            p.data_loaded = "\t\t\t\tlogRet = new Series<double>(this);\n".into();
            p.on_bar_update = "\t\t\tif (CurrentBar == 0 || Close[1] <= 0 || Close[0] <= 0) { logRet[0] = 0; return; }\n\t\t\tlogRet[0] = Math.Log(Close[0] / Close[1]);\n\t\t\tif (CurrentBar < Period + 1) return;\n\t\t\tValues[0][0] = StdDev(logRet, Period)[0] * Math.Sqrt(252.0) * 100.0;\n".into();
            p.properties = int_prop("Period", "Ventana retornos", 5, 1);
            set_params(&mut p, &[("int", "Period", "period")]);
        }
        Formula::MassIndex { ema_period, sum_period } => {
            p.fields = "\t\tprivate Series<double> rng;\n\t\tprivate Series<double> e1;\n\t\tprivate Series<double> ratioS;\n".into();
            p.defaults = format!("\t\t\t\tEmaPeriod = {ema_period};\n\t\t\t\tSumPeriod = {sum_period};\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"MassIndex\");\n\t\t\t\tAddLine(Brushes.Crimson, 27.0, \"Bulge 27\");\n\t\t\t\tAddLine(Brushes.ForestGreen, 26.5, \"Trigger 26.5\");\n");
            p.data_loaded = "\t\t\t\trng = new Series<double>(this);\n\t\t\t\te1 = new Series<double>(this);\n\t\t\t\tratioS = new Series<double>(this);\n".into();
            p.on_bar_update = "\t\t\trng[0] = Math.Max(TickSize, High[0] - Low[0]);\n\t\t\te1[0] = EMA(rng, EmaPeriod)[0];\n\t\t\tdouble e2 = EMA(e1, EmaPeriod)[0];\n\t\t\tratioS[0] = e2 > 1e-9 ? e1[0] / e2 : 1.0;\n\t\t\tif (CurrentBar < SumPeriod + EmaPeriod) return;\n\t\t\tdouble sum = 0.0;\n\t\t\tfor (int i = 0; i < SumPeriod; i++) sum += ratioS[i];\n\t\t\tValues[0][0] = sum;\n".into();
            p.properties = format!("{}{}", int_prop("EmaPeriod", "EMA", 2, 1), int_prop("SumPeriod", "Suma", 5, 2));
            set_params(&mut p, &[("int", "EmaPeriod", "emaPeriod"), ("int", "SumPeriod", "sumPeriod")]);
        }
        Formula::RangeExpansion { period, mult } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tMultiplier = {mult};\n\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, \"RangeRatio\");\n\t\t\t\tAddLine(Brushes.DarkOrange, {mult}, \"Expansion\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble sum = 0.0;\n\t\t\tfor (int i = 1; i <= Period; i++) sum += (High[i] - Low[i]);\n\t\t\tdouble avg = Math.Max(TickSize, sum / Period);\n\t\t\tdouble ratio = (High[0] - Low[0]) / avg;\n\t\t\tValues[0][0] = ratio;\n\t\t\tPlotBrushes[0][0] = ratio >= Multiplier ? Brushes.DarkOrange : Brushes.SteelBlue;\n".into();
            p.properties = format!("{}{}", int_prop("Period", "Media de rango", 3, 1), double_prop("Multiplier", "Multiplicador", "1.0", 2));
            set_params(&mut p, &[("int", "Period", "period"), ("double", "Multiplier", "multiplier")]);
        }
        Formula::InsideBarCompression { min_bars } => {
            p.fields = "\t\tprivate int streak;\n".into();
            p.defaults = format!("\t\t\t\tMinBars = {min_bars};\n\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, \"InsideCount\");\n\t\t\t\tAddLine(Brushes.Crimson, {min_bars}, \"Compresion\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < 1) return;\n\t\t\tif (High[0] <= High[1] && Low[0] >= Low[1]) streak++;\n\t\t\telse streak = 0;\n\t\t\tValues[0][0] = streak;\n\t\t\tPlotBrushes[0][0] = streak >= MinBars ? Brushes.Crimson : Brushes.SteelBlue;\n".into();
            p.properties = int_prop("MinBars", "Minimo barras internas", 1, 1);
            set_params(&mut p, &[("int", "MinBars", "minBars")]);
        }
        Formula::NarrowRange { lookback } => {
            p.defaults = format!("\t\t\t\tLookback = {lookback};\n\t\t\t\tAddPlot(new Stroke(Brushes.DarkOrange, 3), PlotStyle.Dot, \"NR\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Lookback) return;\n\t\t\tdouble cur = High[0] - Low[0];\n\t\t\tbool narrowest = true;\n\t\t\tfor (int i = 1; i < Lookback; i++) if ((High[i] - Low[i]) <= cur) { narrowest = false; break; }\n\t\t\tif (narrowest) Values[0][0] = High[0] + TickSize * 3;\n".into();
            p.properties = int_prop("Lookback", "Ventana NR", 2, 1);
            set_params(&mut p, &[("int", "Lookback", "lookback")]);
        }
        Formula::ChandelierStop { period, mult, is_long } => {
            let color = if *is_long { "Brushes.ForestGreen" } else { "Brushes.Crimson" };
            let name = if *is_long { "ChandelierLong" } else { "ChandelierShort" };
            let expr = if *is_long {
                "MAX(High, Period)[0] - ATR(Period)[0] * Multiplier"
            } else {
                "MIN(Low, Period)[0] + ATR(Period)[0] * Multiplier"
            };
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tMultiplier = {mult};\n\t\t\t\tAddPlot(new Stroke({color}, 2), PlotStyle.Line, \"{name}\");\n");
            p.on_bar_update = format!("\t\t\tif (CurrentBar < Period) return;\n\t\t\tValues[0][0] = {expr};\n");
            p.properties = format!("{}{}", int_prop("Period", "Periodo", 3, 1), double_prop("Multiplier", "Multiplicador ATR", "0.5", 2));
            set_params(&mut p, &[("int", "Period", "period"), ("double", "Multiplier", "multiplier")]);
        }
        Formula::VolRegime { fast, slow } => {
            p.defaults = format!("\t\t\t\tFastPeriod = {fast};\n\t\t\t\tSlowPeriod = {slow};\n\t\t\t\tAddPlot(new Stroke(Brushes.Black, 2), PlotStyle.Bar, \"Regimen\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Normal\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < SlowPeriod + 1) return;\n\t\t\tdouble ratio = ATR(FastPeriod)[0] / Math.Max(TickSize, ATR(SlowPeriod)[0]);\n\t\t\tint reg = ratio > 1.25 ? 1 : (ratio < 0.80 ? -1 : 0);\n\t\t\tValues[0][0] = reg;\n\t\t\tPlotBrushes[0][0] = reg > 0 ? Brushes.Crimson : (reg < 0 ? Brushes.SteelBlue : Brushes.Gray);\n".into();
            p.properties = format!("{}{}", int_prop("FastPeriod", "ATR rapido", 2, 1), int_prop("SlowPeriod", "ATR lento", 10, 2));
            set_params(&mut p, &[("int", "FastPeriod", "fastPeriod"), ("int", "SlowPeriod", "slowPeriod")]);
        }
        Formula::PercentEnvelope { period, pct } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tPercent = {pct};\n\t\t\t\tAddPlot(Brushes.Black, \"SMA\");\n\t\t\t\tAddPlot(Brushes.SteelBlue, \"Upper\");\n\t\t\t\tAddPlot(Brushes.SteelBlue, \"Lower\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble m = SMA(Period)[0];\n\t\t\tdouble d = m * (Percent / 100.0);\n\t\t\tValues[0][0] = m;\n\t\t\tValues[1][0] = m + d;\n\t\t\tValues[2][0] = m - d;\n".into();
            p.properties = format!("{}{}", int_prop("Period", "Periodo SMA", 2, 1), double_prop("Percent", "Porcentaje %", "0.05", 2));
            set_params(&mut p, &[("int", "Period", "period"), ("double", "Percent", "percent")]);
        }

        // ======================= 4. VOLUME =======================
        Formula::RelativeVolume { period, spike_mult } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tSpikeMult = {spike_mult};\n\t\t\t\tAddPlot(new Stroke(Brushes.SteelBlue, 2), PlotStyle.Bar, \"RVOL\");\n\t\t\t\tAddLine(Brushes.Gray, 1.0, \"Promedio\");\n\t\t\t\tAddLine(Brushes.DarkOrange, {spike_mult}, \"Pico\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble avg = Math.Max(1.0, SMA(Volume, Period)[0]);\n\t\t\tdouble rv = Volume[0] / avg;\n\t\t\tValues[0][0] = rv;\n\t\t\tPlotBrushes[0][0] = rv >= SpikeMult ? Brushes.DarkOrange : (Close[0] >= Open[0] ? Brushes.ForestGreen : Brushes.Crimson);\n".into();
            p.properties = format!("{}{}", int_prop("Period", "Periodo volumen", 2, 1), double_prop("SpikeMult", "Multiplicador pico", "1.1", 2));
            set_params(&mut p, &[("int", "Period", "period"), ("double", "SpikeMult", "spikeMult")]);
        }
        Formula::ObvSignal { signal_period } => {
            p.defaults = format!("\t\t\t\tSignalPeriod = {signal_period};\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"OBV\");\n\t\t\t\tAddPlot(Brushes.DarkOrange, \"Signal\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < SignalPeriod) return;\n\t\t\tValues[0][0] = OBV()[0];\n\t\t\tValues[1][0] = EMA(OBV(), SignalPeriod)[0];\n".into();
            p.properties = int_prop("SignalPeriod", "Periodo senal", 2, 1);
            set_params(&mut p, &[("int", "SignalPeriod", "signalPeriod")]);
        }
        Formula::VwapAtrDistance { atr_period } => {
            p.fields = "\t\tprivate double cumPv;\n\t\tprivate double cumVol;\n".into();
            p.defaults = format!("\t\t\t\tAtrPeriod = {atr_period};\n\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, \"DistVWAP\");\n\t\t\t\tAddLine(Brushes.Crimson, 2.0, \"+2 ATR\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"VWAP\");\n\t\t\t\tAddLine(Brushes.ForestGreen, -2.0, \"-2 ATR\");\n");
            p.on_bar_update = "\t\t\tif (Bars.IsFirstBarOfSession || CurrentBar == 0) { cumPv = 0; cumVol = 0; }\n\t\t\tdouble tp = (High[0] + Low[0] + Close[0]) / 3.0;\n\t\t\tdouble v = Math.Max(1.0, Volume[0]);\n\t\t\tcumPv += tp * v; cumVol += v;\n\t\t\tif (CurrentBar < AtrPeriod) return;\n\t\t\tdouble vwap = cumPv / cumVol;\n\t\t\tdouble d = (Close[0] - vwap) / Math.Max(TickSize, ATR(AtrPeriod)[0]);\n\t\t\tValues[0][0] = d;\n\t\t\tPlotBrushes[0][0] = d >= 0 ? Brushes.ForestGreen : Brushes.Crimson;\n".into();
            p.properties = int_prop("AtrPeriod", "Periodo ATR", 2, 1);
            set_params(&mut p, &[("int", "AtrPeriod", "atrPeriod")]);
        }
        Formula::ChaikinMoneyFlow { period } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tAddPlot(new Stroke(Brushes.ForestGreen, 2), PlotStyle.Bar, \"CMF\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Cero\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble c = ChaikinMoneyFlow(Period)[0];\n\t\t\tValues[0][0] = c;\n\t\t\tPlotBrushes[0][0] = c >= 0 ? Brushes.ForestGreen : Brushes.Crimson;\n".into();
            p.properties = int_prop("Period", "Periodo CMF", 2, 1);
            set_params(&mut p, &[("int", "Period", "period")]);
        }
        Formula::AccumDistSignal { signal_period } => {
            p.defaults = format!("\t\t\t\tSignalPeriod = {signal_period};\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"ADL\");\n\t\t\t\tAddPlot(Brushes.DarkOrange, \"Signal\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < SignalPeriod) return;\n\t\t\tValues[0][0] = ADL()[0];\n\t\t\tValues[1][0] = EMA(ADL(), SignalPeriod)[0];\n".into();
            p.properties = int_prop("SignalPeriod", "Periodo senal", 2, 1);
            set_params(&mut p, &[("int", "SignalPeriod", "signalPeriod")]);
        }
        Formula::VolumeSpike { period, mult } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tMultiplier = {mult};\n\t\t\t\tAddPlot(new Stroke(Brushes.DarkOrange, 3), PlotStyle.Dot, \"VolSpike\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble avg = Math.Max(1.0, SMA(Volume, Period)[0]);\n\t\t\tif (Volume[0] >= avg * Multiplier)\n\t\t\t{\n\t\t\t\tValues[0][0] = Close[0] >= Open[0] ? Low[0] - TickSize * 3 : High[0] + TickSize * 3;\n\t\t\t\tPlotBrushes[0][0] = Close[0] >= Open[0] ? Brushes.ForestGreen : Brushes.Crimson;\n\t\t\t}\n".into();
            p.properties = format!("{}{}", int_prop("Period", "Media volumen", 3, 1), double_prop("Multiplier", "Multiplicador", "1.2", 2));
            set_params(&mut p, &[("int", "Period", "period"), ("double", "Multiplier", "multiplier")]);
        }
        Formula::ForceIndex { period } => {
            p.fields = "\t\tprivate Series<double> rawForce;\n".into();
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, \"ForceIndex\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Cero\");\n");
            p.data_loaded = "\t\t\t\trawForce = new Series<double>(this);\n".into();
            p.on_bar_update = "\t\t\tif (CurrentBar < 1) { rawForce[0] = 0; return; }\n\t\t\trawForce[0] = (Close[0] - Close[1]) * Volume[0];\n\t\t\tif (CurrentBar < Period + 1) return;\n\t\t\tValues[0][0] = EMA(rawForce, Period)[0];\n".into();
            p.properties = int_prop("Period", "Periodo EMA", 2, 1);
            set_params(&mut p, &[("int", "Period", "period")]);
        }
        Formula::EaseOfMovement { period } => {
            p.fields = "\t\tprivate Series<double> rawEmv;\n".into();
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tAddPlot(Brushes.DarkCyan, \"EMV\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Cero\");\n");
            p.data_loaded = "\t\t\t\trawEmv = new Series<double>(this);\n".into();
            p.on_bar_update = "\t\t\tif (CurrentBar < 1) { rawEmv[0] = 0; return; }\n\t\t\tdouble dm = ((High[0] + Low[0]) * 0.5) - ((High[1] + Low[1]) * 0.5);\n\t\t\tdouble hl = Math.Max(TickSize, High[0] - Low[0]);\n\t\t\tdouble boxRatio = (Math.Max(1.0, Volume[0]) / 10000.0) / hl;\n\t\t\trawEmv[0] = boxRatio > 1e-9 ? dm / boxRatio : 0.0;\n\t\t\tif (CurrentBar < Period + 1) return;\n\t\t\tValues[0][0] = SMA(rawEmv, Period)[0];\n".into();
            p.properties = int_prop("Period", "Periodo SMA", 2, 1);
            set_params(&mut p, &[("int", "Period", "period")]);
        }
        Formula::KlingerVolume { fast, slow, signal } => {
            p.fields = "\t\tprivate Series<double> vf;\n".into();
            p.defaults = format!("\t\t\t\tFastPeriod = {fast};\n\t\t\t\tSlowPeriod = {slow};\n\t\t\t\tSignalPeriod = {signal};\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"KVO\");\n\t\t\t\tAddPlot(Brushes.DarkOrange, \"Signal\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Cero\");\n");
            p.data_loaded = "\t\t\t\tvf = new Series<double>(this);\n".into();
            p.on_bar_update = "\t\t\tif (CurrentBar < 1) { vf[0] = 0; return; }\n\t\t\tdouble hlc0 = High[0] + Low[0] + Close[0];\n\t\t\tdouble hlc1 = High[1] + Low[1] + Close[1];\n\t\t\tdouble trend = hlc0 >= hlc1 ? 1.0 : -1.0;\n\t\t\tvf[0] = Volume[0] * trend;\n\t\t\tif (CurrentBar < SlowPeriod) return;\n\t\t\tdouble kvo = EMA(vf, FastPeriod)[0] - EMA(vf, SlowPeriod)[0];\n\t\t\tValues[0][0] = kvo;\n\t\t\tValues[1][0] = EMA(Values[0], SignalPeriod)[0];\n".into();
            p.properties = format!("{}{}{}", int_prop("FastPeriod", "Rapida", 2, 1), int_prop("SlowPeriod", "Lenta", 5, 2), int_prop("SignalPeriod", "Senal", 2, 3));
            set_params(&mut p, &[("int", "FastPeriod", "fastPeriod"), ("int", "SlowPeriod", "slowPeriod"), ("int", "SignalPeriod", "signalPeriod")]);
        }
        Formula::VolumeOsc { fast, slow } => {
            p.defaults = format!("\t\t\t\tFastPeriod = {fast};\n\t\t\t\tSlowPeriod = {slow};\n\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, \"VolOsc%\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Cero\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < SlowPeriod) return;\n\t\t\tdouble s = Math.Max(1.0, EMA(Volume, SlowPeriod)[0]);\n\t\t\tdouble v = ((EMA(Volume, FastPeriod)[0] - s) / s) * 100.0;\n\t\t\tValues[0][0] = v;\n\t\t\tPlotBrushes[0][0] = v >= 0 ? Brushes.ForestGreen : Brushes.Crimson;\n".into();
            p.properties = format!("{}{}", int_prop("FastPeriod", "Rapida", 2, 1), int_prop("SlowPeriod", "Lenta", 5, 2));
            set_params(&mut p, &[("int", "FastPeriod", "fastPeriod"), ("int", "SlowPeriod", "slowPeriod")]);
        }
        Formula::VolumePriceTrend { signal_period } => {
            p.fields = "\t\tprivate Series<double> vpt;\n".into();
            p.defaults = format!("\t\t\t\tSignalPeriod = {signal_period};\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"VPT\");\n\t\t\t\tAddPlot(Brushes.DarkOrange, \"Signal\");\n");
            p.data_loaded = "\t\t\t\tvpt = new Series<double>(this);\n".into();
            p.on_bar_update = "\t\t\tif (CurrentBar < 1 || Math.Abs(Close[1]) < 1e-9) { vpt[0] = 0; return; }\n\t\t\tvpt[0] = vpt[1] + Volume[0] * ((Close[0] - Close[1]) / Close[1]);\n\t\t\tValues[0][0] = vpt[0];\n\t\t\tValues[1][0] = EMA(vpt, SignalPeriod)[0];\n".into();
            p.properties = int_prop("SignalPeriod", "Periodo senal", 2, 1);
            set_params(&mut p, &[("int", "SignalPeriod", "signalPeriod")]);
        }
        Formula::NegativeVolumeIndex { signal_period } => {
            p.fields = "\t\tprivate Series<double> nvi;\n".into();
            p.defaults = format!("\t\t\t\tSignalPeriod = {signal_period};\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"NVI\");\n\t\t\t\tAddPlot(Brushes.DarkOrange, \"Signal\");\n");
            p.data_loaded = "\t\t\t\tnvi = new Series<double>(this);\n".into();
            p.on_bar_update = "\t\t\tif (CurrentBar < 1 || Math.Abs(Close[1]) < 1e-9) { nvi[0] = 1000.0; return; }\n\t\t\tnvi[0] = Volume[0] < Volume[1] ? nvi[1] * (1.0 + (Close[0] - Close[1]) / Close[1]) : nvi[1];\n\t\t\tValues[0][0] = nvi[0];\n\t\t\tValues[1][0] = EMA(nvi, SignalPeriod)[0];\n".into();
            p.properties = int_prop("SignalPeriod", "Periodo senal", 2, 1);
            set_params(&mut p, &[("int", "SignalPeriod", "signalPeriod")]);
        }
        Formula::PositiveVolumeIndex { signal_period } => {
            p.fields = "\t\tprivate Series<double> pvi;\n".into();
            p.defaults = format!("\t\t\t\tSignalPeriod = {signal_period};\n\t\t\t\tAddPlot(Brushes.ForestGreen, \"PVI\");\n\t\t\t\tAddPlot(Brushes.DarkOrange, \"Signal\");\n");
            p.data_loaded = "\t\t\t\tpvi = new Series<double>(this);\n".into();
            p.on_bar_update = "\t\t\tif (CurrentBar < 1 || Math.Abs(Close[1]) < 1e-9) { pvi[0] = 1000.0; return; }\n\t\t\tpvi[0] = Volume[0] > Volume[1] ? pvi[1] * (1.0 + (Close[0] - Close[1]) / Close[1]) : pvi[1];\n\t\t\tValues[0][0] = pvi[0];\n\t\t\tValues[1][0] = EMA(pvi, SignalPeriod)[0];\n".into();
            p.properties = int_prop("SignalPeriod", "Periodo senal", 2, 1);
            set_params(&mut p, &[("int", "SignalPeriod", "signalPeriod")]);
        }
        Formula::BarDeltaProxy { smooth } => {
            p.fields = "\t\tprivate Series<double> rawDelta;\n".into();
            p.defaults = format!("\t\t\t\tSmooth = {smooth};\n\t\t\t\tAddPlot(new Stroke(Brushes.ForestGreen, 2), PlotStyle.Bar, \"DeltaProxy\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Cero\");\n");
            p.data_loaded = "\t\t\t\trawDelta = new Series<double>(this);\n".into();
            p.on_bar_update = "\t\t\tdouble rng = Math.Max(TickSize, High[0] - Low[0]);\n\t\t\tdouble clv = ((Close[0] - Low[0]) - (High[0] - Close[0])) / rng;\n\t\t\trawDelta[0] = Volume[0] * clv;\n\t\t\tdouble val = Smooth > 1 ? EMA(rawDelta, Smooth)[0] : rawDelta[0];\n\t\t\tValues[0][0] = val;\n\t\t\tPlotBrushes[0][0] = val >= 0 ? Brushes.ForestGreen : Brushes.Crimson;\n".into();
            p.properties = int_prop("Smooth", "Suavizado", 1, 1);
            set_params(&mut p, &[("int", "Smooth", "smooth")]);
        }
        Formula::CumDeltaProxy {} => {
            p.fields = "\t\tprivate double cumDelta;\n".into();
            p.defaults = "\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, \"CumDelta\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Cero\");\n".into();
            p.on_bar_update = "\t\t\tif (Bars.IsFirstBarOfSession || CurrentBar == 0) cumDelta = 0.0;\n\t\t\tdouble rng = Math.Max(TickSize, High[0] - Low[0]);\n\t\t\tdouble clv = ((Close[0] - Low[0]) - (High[0] - Close[0])) / rng;\n\t\t\tcumDelta += Volume[0] * clv;\n\t\t\tValues[0][0] = cumDelta;\n\t\t\tPlotBrushes[0][0] = cumDelta >= 0 ? Brushes.ForestGreen : Brushes.Crimson;\n".into();
        }
        Formula::VwapSlope { lookback } => {
            p.fields = "\t\tprivate double cumPv;\n\t\tprivate double cumVol;\n\t\tprivate Series<double> vwapS;\n".into();
            p.defaults = format!("\t\t\t\tLookback = {lookback};\n\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, \"VwapSlopeTicks\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Cero\");\n");
            p.data_loaded = "\t\t\t\tvwapS = new Series<double>(this);\n".into();
            p.on_bar_update = "\t\t\tif (Bars.IsFirstBarOfSession || CurrentBar == 0) { cumPv = 0; cumVol = 0; }\n\t\t\tdouble tp = (High[0] + Low[0] + Close[0]) / 3.0;\n\t\t\tdouble v = Math.Max(1.0, Volume[0]);\n\t\t\tcumPv += tp * v; cumVol += v;\n\t\t\tvwapS[0] = cumPv / cumVol;\n\t\t\tif (CurrentBar < Lookback) return;\n\t\t\tdouble ticks = (vwapS[0] - vwapS[Lookback]) / Math.Max(1e-9, TickSize * Lookback);\n\t\t\tValues[0][0] = ticks;\n\t\t\tPlotBrushes[0][0] = ticks >= 0 ? Brushes.ForestGreen : Brushes.Crimson;\n".into();
            p.properties = int_prop("Lookback", "Barras pendiente", 1, 1);
            set_params(&mut p, &[("int", "Lookback", "lookback")]);
        }
        Formula::VwmaTrend { period } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tAddPlot(new Stroke(Brushes.DarkSlateBlue, 2), PlotStyle.Line, \"VWMA\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble pv = 0.0, vol = 0.0;\n\t\t\tfor (int i = 0; i < Period; i++) { double v = Math.Max(1.0, Volume[i]); pv += Close[i] * v; vol += v; }\n\t\t\tValues[0][0] = pv / vol;\n".into();
            p.properties = int_prop("Period", "Periodo VWMA", 2, 1);
            set_params(&mut p, &[("int", "Period", "period")]);
        }
        Formula::ClimaxVolume { period, vol_mult, range_mult } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tVolMult = {vol_mult};\n\t\t\t\tRangeMult = {range_mult};\n\t\t\t\tAddPlot(new Stroke(Brushes.Crimson, 3), PlotStyle.TriangleDown, \"Climax\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble avgV = Math.Max(1.0, SMA(Volume, Period)[0]);\n\t\t\tdouble atr = Math.Max(TickSize, ATR(Period)[0]);\n\t\t\tif (Volume[0] >= avgV * VolMult && (High[0] - Low[0]) >= atr * RangeMult)\n\t\t\t\tValues[0][0] = Close[0] >= Open[0] ? High[0] + TickSize * 4 : Low[0] - TickSize * 4;\n".into();
            p.properties = format!("{}{}{}", int_prop("Period", "Periodo", 3, 1), double_prop("VolMult", "Mult volumen", "1.2", 2), double_prop("RangeMult", "Mult rango ATR", "1.0", 3));
            set_params(&mut p, &[("int", "Period", "period"), ("double", "VolMult", "volMult"), ("double", "RangeMult", "rangeMult")]);
        }
        Formula::DryUpVolume { period, low_mult } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tLowMult = {low_mult};\n\t\t\t\tAddPlot(new Stroke(Brushes.SteelBlue, 3), PlotStyle.Dot, \"DryUp\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble avgV = Math.Max(1.0, SMA(Volume, Period)[0]);\n\t\t\tif (Volume[0] <= avgV * LowMult) Values[0][0] = Low[0] - TickSize * 3;\n".into();
            p.properties = format!("{}{}", int_prop("Period", "Periodo", 3, 1), double_prop("LowMult", "Fraccion maxima", "0.1", 2));
            set_params(&mut p, &[("int", "Period", "period"), ("double", "LowMult", "lowMult")]);
        }
        Formula::UpDownVolumeRatio { period } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tAddPlot(new Stroke(Brushes.ForestGreen, 2), PlotStyle.Line, \"UpVol%\");\n\t\t\t\tAddLine(Brushes.Gray, 50, \"Equilibrio\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble up = 0.0, tot = 0.0;\n\t\t\tfor (int i = 0; i < Period; i++) { tot += Volume[i]; if (Close[i] >= Open[i]) up += Volume[i]; }\n\t\t\tValues[0][0] = tot > 0 ? (up / tot) * 100.0 : 50.0;\n".into();
            p.properties = int_prop("Period", "Periodo", 2, 1);
            set_params(&mut p, &[("int", "Period", "period")]);
        }

        // ======================= 5. STRUCTURE =======================
        Formula::OpeningRange { minutes, show_ext } => {
            p.fields = "\t\tprivate DateTime sessionStart;\n\t\tprivate double orHigh;\n\t\tprivate double orLow;\n\t\tprivate bool initialized;\n".into();
            let plots = if *show_ext {
                "\t\t\t\tAddPlot(Brushes.ForestGreen, \"OR High\");\n\t\t\t\tAddPlot(Brushes.Gray, \"OR Mid\");\n\t\t\t\tAddPlot(Brushes.Crimson, \"OR Low\");\n\t\t\t\tAddPlot(Brushes.SteelBlue, \"Ext +1x\");\n\t\t\t\tAddPlot(Brushes.SteelBlue, \"Ext -1x\");\n"
            } else {
                "\t\t\t\tAddPlot(Brushes.ForestGreen, \"OR High\");\n\t\t\t\tAddPlot(Brushes.Gray, \"OR Mid\");\n\t\t\t\tAddPlot(Brushes.Crimson, \"OR Low\");\n"
            };
            let ext_assign = if *show_ext {
                "\t\t\tdouble span = orHigh - orLow;\n\t\t\tValues[3][0] = orHigh + span;\n\t\t\tValues[4][0] = orLow - span;\n"
            } else {
                ""
            };
            p.defaults = format!("\t\t\t\tMinutes = {minutes};\n{plots}");
            p.on_bar_update = format!("\t\t\tif (Bars.IsFirstBarOfSession || !initialized)\n\t\t\t{{\n\t\t\t\tsessionStart = Time[0];\n\t\t\t\torHigh = High[0];\n\t\t\t\torLow = Low[0];\n\t\t\t\tinitialized = true;\n\t\t\t}}\n\t\t\telse if ((Time[0] - sessionStart).TotalMinutes <= Minutes)\n\t\t\t{{\n\t\t\t\tif (High[0] > orHigh) orHigh = High[0];\n\t\t\t\tif (Low[0] < orLow) orLow = Low[0];\n\t\t\t}}\n\t\t\tValues[0][0] = orHigh;\n\t\t\tValues[1][0] = (orHigh + orLow) * 0.5;\n\t\t\tValues[2][0] = orLow;\n{ext_assign}");
            p.properties = int_prop("Minutes", "Minutos rango apertura", 1, 1);
            set_params(&mut p, &[("int", "Minutes", "minutes")]);
        }
        Formula::FloorPivots { mode } => {
            p.fields = "\t\tprivate double curHigh;\n\t\tprivate double curLow;\n\t\tprivate double curClose;\n\t\tprivate double prevHigh;\n\t\tprivate double prevLow;\n\t\tprivate double prevClose;\n\t\tprivate bool hasPrev;\n".into();
            p.defaults = "\t\t\t\tAddPlot(Brushes.Black, \"Pivot\");\n\t\t\t\tAddPlot(Brushes.Crimson, \"R1\");\n\t\t\t\tAddPlot(Brushes.DarkOrange, \"R2\");\n\t\t\t\tAddPlot(Brushes.ForestGreen, \"S1\");\n\t\t\t\tAddPlot(Brushes.Teal, \"S2\");\n".into();
            let formula_lines = match mode.as_str() {
                "Camarilla" => "\t\t\tdouble rng = prevHigh - prevLow;\n\t\t\tdouble pp = (prevHigh + prevLow + prevClose) / 3.0;\n\t\t\tValues[0][0] = pp;\n\t\t\tValues[1][0] = prevClose + rng * 1.1 / 4.0;\n\t\t\tValues[2][0] = prevClose + rng * 1.1 / 2.0;\n\t\t\tValues[3][0] = prevClose - rng * 1.1 / 4.0;\n\t\t\tValues[4][0] = prevClose - rng * 1.1 / 2.0;\n",
                "Woodie" => "\t\t\tdouble pp = (prevHigh + prevLow + 2.0 * prevClose) / 4.0;\n\t\t\tdouble rng = prevHigh - prevLow;\n\t\t\tValues[0][0] = pp;\n\t\t\tValues[1][0] = 2.0 * pp - prevLow;\n\t\t\tValues[2][0] = pp + rng;\n\t\t\tValues[3][0] = 2.0 * pp - prevHigh;\n\t\t\tValues[4][0] = pp - rng;\n",
                "Fibonacci" => "\t\t\tdouble pp = (prevHigh + prevLow + prevClose) / 3.0;\n\t\t\tdouble rng = prevHigh - prevLow;\n\t\t\tValues[0][0] = pp;\n\t\t\tValues[1][0] = pp + rng * 0.382;\n\t\t\tValues[2][0] = pp + rng * 0.618;\n\t\t\tValues[3][0] = pp - rng * 0.382;\n\t\t\tValues[4][0] = pp - rng * 0.618;\n",
                _ => "\t\t\tdouble pp = (prevHigh + prevLow + prevClose) / 3.0;\n\t\t\tdouble rng = prevHigh - prevLow;\n\t\t\tValues[0][0] = pp;\n\t\t\tValues[1][0] = 2.0 * pp - prevLow;\n\t\t\tValues[2][0] = pp + rng;\n\t\t\tValues[3][0] = 2.0 * pp - prevHigh;\n\t\t\tValues[4][0] = pp - rng;\n",
            };
            p.on_bar_update = format!("\t\t\tif (CurrentBar == 0) {{ curHigh = High[0]; curLow = Low[0]; curClose = Close[0]; return; }}\n\t\t\tif (Bars.IsFirstBarOfSession)\n\t\t\t{{\n\t\t\t\tprevHigh = curHigh; prevLow = curLow; prevClose = curClose; hasPrev = true;\n\t\t\t\tcurHigh = High[0]; curLow = Low[0]; curClose = Close[0];\n\t\t\t}}\n\t\t\telse\n\t\t\t{{\n\t\t\t\tif (High[0] > curHigh) curHigh = High[0];\n\t\t\t\tif (Low[0] < curLow) curLow = Low[0];\n\t\t\t\tcurClose = Close[0];\n\t\t\t}}\n\t\t\tif (!hasPrev) return;\n{formula_lines}");
        }
        Formula::WeeklyLevels {} => {
            p.fields = "\t\tprivate int lastWeek = -1;\n\t\tprivate double wHigh, wLow, prevWHigh, prevWLow;\n\t\tprivate bool hasPrev;\n".into();
            p.defaults = "\t\t\t\tAddPlot(Brushes.ForestGreen, \"PrevWeekHigh\");\n\t\t\t\tAddPlot(Brushes.Gray, \"PrevWeekMid\");\n\t\t\t\tAddPlot(Brushes.Crimson, \"PrevWeekLow\");\n".into();
            p.on_bar_update = "\t\t\tint wk = CultureInfo.InvariantCulture.Calendar.GetWeekOfYear(Time[0], CalendarWeekRule.FirstFourDayWeek, DayOfWeek.Monday);\n\t\t\tif (lastWeek == -1) { lastWeek = wk; wHigh = High[0]; wLow = Low[0]; return; }\n\t\t\tif (wk != lastWeek) { prevWHigh = wHigh; prevWLow = wLow; hasPrev = true; wHigh = High[0]; wLow = Low[0]; lastWeek = wk; }\n\t\t\telse { if (High[0] > wHigh) wHigh = High[0]; if (Low[0] < wLow) wLow = Low[0]; }\n\t\t\tif (!hasPrev) return;\n\t\t\tValues[0][0] = prevWHigh;\n\t\t\tValues[1][0] = (prevWHigh + prevWLow) * 0.5;\n\t\t\tValues[2][0] = prevWLow;\n".into();
        }
        Formula::SessionRange { start_hhmm, end_hhmm, label } => {
            p.fields = "\t\tprivate double rHigh;\n\t\tprivate double rLow;\n\t\tprivate bool inWin;\n\t\tprivate bool hasRange;\n".into();
            p.defaults = format!("\t\t\t\tStartHHMM = {start_hhmm};\n\t\t\t\tEndHHMM = {end_hhmm};\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"{label} High\");\n\t\t\t\tAddPlot(Brushes.DarkOrange, \"{label} Low\");\n");
            p.on_bar_update = "\t\t\tint hhmm = Time[0].Hour * 100 + Time[0].Minute;\n\t\t\tbool inside = StartHHMM < EndHHMM ? (hhmm >= StartHHMM && hhmm < EndHHMM) : (hhmm >= StartHHMM || hhmm < EndHHMM);\n\t\t\tif (inside && !inWin) { rHigh = High[0]; rLow = Low[0]; hasRange = true; }\n\t\t\telse if (inside) { if (High[0] > rHigh) rHigh = High[0]; if (Low[0] < rLow) rLow = Low[0]; }\n\t\t\tinWin = inside;\n\t\t\tif (!hasRange) return;\n\t\t\tValues[0][0] = rHigh;\n\t\t\tValues[1][0] = rLow;\n".into();
            p.properties = format!("{}{}", int_prop("StartHHMM", "Inicio HHMM", 0, 1), int_prop("EndHHMM", "Fin HHMM", 0, 2));
            set_params(&mut p, &[("int", "StartHHMM", "startHHMM"), ("int", "EndHHMM", "endHHMM")]);
        }
        Formula::IntradayMidpoint {} => {
            p.fields = "\t\tprivate double sHigh;\n\t\tprivate double sLow;\n".into();
            p.defaults = "\t\t\t\tAddPlot(new Stroke(Brushes.Black, 2), PlotStyle.Line, \"Mid50\");\n".into();
            p.on_bar_update = "\t\t\tif (Bars.IsFirstBarOfSession || CurrentBar == 0) { sHigh = High[0]; sLow = Low[0]; }\n\t\t\telse { if (High[0] > sHigh) sHigh = High[0]; if (Low[0] < sLow) sLow = Low[0]; }\n\t\t\tValues[0][0] = (sHigh + sLow) * 0.5;\n".into();
        }
        Formula::SwingHighLow { strength } => {
            p.fields = "\t\tprivate double lastSwingH;\n\t\tprivate double lastSwingL;\n".into();
            p.defaults = format!("\t\t\t\tStrength = {strength};\n\t\t\t\tAddPlot(Brushes.Crimson, \"SwingHigh\");\n\t\t\t\tAddPlot(Brushes.ForestGreen, \"SwingLow\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Strength * 2 + 1) return;\n\t\t\tbool isH = true, isL = true;\n\t\t\tdouble pivotH = High[Strength], pivotL = Low[Strength];\n\t\t\tfor (int i = 0; i <= Strength * 2; i++)\n\t\t\t{\n\t\t\t\tif (i == Strength) continue;\n\t\t\t\tif (High[i] >= pivotH) isH = false;\n\t\t\t\tif (Low[i] <= pivotL) isL = false;\n\t\t\t}\n\t\t\tif (isH) lastSwingH = pivotH;\n\t\t\tif (isL) lastSwingL = pivotL;\n\t\t\tif (lastSwingH > 0) Values[0][0] = lastSwingH;\n\t\t\tif (lastSwingL > 0) Values[1][0] = lastSwingL;\n".into();
            p.properties = int_prop("Strength", "Fuerza fractal", 2, 1);
            set_params(&mut p, &[("int", "Strength", "strength")]);
        }
        Formula::BreakOfStructure { strength } => {
            p.fields = "\t\tprivate double lastSwingH;\n\t\tprivate double lastSwingL;\n".into();
            p.defaults = format!("\t\t\t\tStrength = {strength};\n\t\t\t\tAddPlot(Brushes.Crimson, \"NivelH\");\n\t\t\t\tAddPlot(Brushes.ForestGreen, \"NivelL\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Strength * 2 + 1) return;\n\t\t\tbool isH = true, isL = true;\n\t\t\tdouble pivotH = High[Strength], pivotL = Low[Strength];\n\t\t\tfor (int i = 0; i <= Strength * 2; i++)\n\t\t\t{\n\t\t\t\tif (i == Strength) continue;\n\t\t\t\tif (High[i] >= pivotH) isH = false;\n\t\t\t\tif (Low[i] <= pivotL) isL = false;\n\t\t\t}\n\t\t\tif (isH) lastSwingH = pivotH;\n\t\t\tif (isL) lastSwingL = pivotL;\n\t\t\tif (lastSwingH > 0)\n\t\t\t{\n\t\t\t\tValues[0][0] = lastSwingH;\n\t\t\t\tif (Close[1] <= lastSwingH && Close[0] > lastSwingH)\n\t\t\t\t\tDraw.ArrowUp(this, \"BOSU\" + CurrentBar, false, 0, Low[0] - TickSize * 4, Brushes.ForestGreen);\n\t\t\t}\n\t\t\tif (lastSwingL > 0)\n\t\t\t{\n\t\t\t\tValues[1][0] = lastSwingL;\n\t\t\t\tif (Close[1] >= lastSwingL && Close[0] < lastSwingL)\n\t\t\t\t\tDraw.ArrowDown(this, \"BOSD\" + CurrentBar, false, 0, High[0] + TickSize * 4, Brushes.Crimson);\n\t\t\t}\n".into();
            p.properties = int_prop("Strength", "Fuerza fractal", 2, 1);
            set_params(&mut p, &[("int", "Strength", "strength")]);
        }
        Formula::RoundNumbers { step_points } => {
            p.defaults = format!("\t\t\t\tStepPoints = {step_points};\n\t\t\t\tAddPlot(Brushes.Gray, \"RoundUp\");\n\t\t\t\tAddPlot(Brushes.Gray, \"RoundDown\");\n");
            p.on_bar_update = "\t\t\tdouble step = Math.Max(TickSize, StepPoints);\n\t\t\tdouble down = Math.Floor(Close[0] / step) * step;\n\t\t\tValues[0][0] = down + step;\n\t\t\tValues[1][0] = down;\n".into();
            p.properties = double_prop("StepPoints", "Paso en puntos", "0.01", 1);
            set_params(&mut p, &[("double", "StepPoints", "stepPoints")]);
        }
        Formula::OvernightGap {} => {
            p.fields = "\t\tprivate double prevClose;\n\t\tprivate double curOpen;\n\t\tprivate bool hasGap;\n".into();
            p.defaults = "\t\t\t\tAddPlot(Brushes.Crimson, \"PrevClose\");\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"SessionOpen\");\n".into();
            p.on_bar_update = "\t\t\tif (CurrentBar == 0) { curOpen = Open[0]; return; }\n\t\t\tif (Bars.IsFirstBarOfSession) { prevClose = Close[1]; curOpen = Open[0]; hasGap = true; }\n\t\t\tif (!hasGap) return;\n\t\t\tValues[0][0] = prevClose;\n\t\t\tValues[1][0] = curOpen;\n".into();
        }
        Formula::PriorDayMidpoint {} => {
            p.fields = "\t\tprivate double curH, curL, prevH, prevL;\n\t\tprivate bool hasPrev;\n".into();
            p.defaults = "\t\t\t\tAddPlot(Brushes.ForestGreen, \"PrevHigh\");\n\t\t\t\tAddPlot(Brushes.Black, \"PrevMid50\");\n\t\t\t\tAddPlot(Brushes.Crimson, \"PrevLow\");\n".into();
            p.on_bar_update = "\t\t\tif (CurrentBar == 0) { curH = High[0]; curL = Low[0]; return; }\n\t\t\tif (Bars.IsFirstBarOfSession) { prevH = curH; prevL = curL; hasPrev = true; curH = High[0]; curL = Low[0]; }\n\t\t\telse { if (High[0] > curH) curH = High[0]; if (Low[0] < curL) curL = Low[0]; }\n\t\t\tif (!hasPrev) return;\n\t\t\tValues[0][0] = prevH;\n\t\t\tValues[1][0] = (prevH + prevL) * 0.5;\n\t\t\tValues[2][0] = prevL;\n".into();
        }
        Formula::DayRangeAdrPct { adr_days } => {
            p.fields = "\t\tprivate readonly List<double> dayRanges = new List<double>();\n\t\tprivate double sHigh, sLow;\n".into();
            p.defaults = format!("\t\t\t\tAdrDays = {adr_days};\n\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, \"ADR%\");\n\t\t\t\tAddLine(Brushes.Crimson, 100, \"100% ADR\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar == 0) { sHigh = High[0]; sLow = Low[0]; return; }\n\t\t\tif (Bars.IsFirstBarOfSession)\n\t\t\t{\n\t\t\t\tdayRanges.Add(sHigh - sLow);\n\t\t\t\tif (dayRanges.Count > AdrDays) dayRanges.RemoveAt(0);\n\t\t\t\tsHigh = High[0]; sLow = Low[0];\n\t\t\t}\n\t\t\telse { if (High[0] > sHigh) sHigh = High[0]; if (Low[0] < sLow) sLow = Low[0]; }\n\t\t\tif (dayRanges.Count == 0) return;\n\t\t\tdouble sum = 0.0;\n\t\t\tforeach (double r in dayRanges) sum += r;\n\t\t\tdouble adr = Math.Max(TickSize, sum / dayRanges.Count);\n\t\t\tValues[0][0] = ((sHigh - sLow) / adr) * 100.0;\n".into();
            p.properties = int_prop("AdrDays", "Dias ADR", 2, 1);
            set_params(&mut p, &[("int", "AdrDays", "adrDays")]);
        }
        Formula::QuarterLevels {} => {
            p.fields = "\t\tprivate double sHigh, sLow;\n".into();
            p.defaults = "\t\t\t\tAddPlot(Brushes.SteelBlue, \"Q75\");\n\t\t\t\tAddPlot(Brushes.Black, \"Q50\");\n\t\t\t\tAddPlot(Brushes.SteelBlue, \"Q25\");\n".into();
            p.on_bar_update = "\t\t\tif (Bars.IsFirstBarOfSession || CurrentBar == 0) { sHigh = High[0]; sLow = Low[0]; }\n\t\t\telse { if (High[0] > sHigh) sHigh = High[0]; if (Low[0] < sLow) sLow = Low[0]; }\n\t\t\tdouble rng = sHigh - sLow;\n\t\t\tValues[0][0] = sLow + rng * 0.75;\n\t\t\tValues[1][0] = sLow + rng * 0.50;\n\t\t\tValues[2][0] = sLow + rng * 0.25;\n".into();
        }
        Formula::PremiumDiscount { lookback } => {
            p.defaults = format!("\t\t\t\tLookback = {lookback};\n\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, \"PremDisc%\");\n\t\t\t\tAddLine(Brushes.Crimson, 70, \"Premium\");\n\t\t\t\tAddLine(Brushes.Gray, 50, \"Equilibrio\");\n\t\t\t\tAddLine(Brushes.ForestGreen, 30, \"Discount\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Lookback) return;\n\t\t\tdouble hi = MAX(High, Lookback)[0];\n\t\t\tdouble lo = MIN(Low, Lookback)[0];\n\t\t\tdouble rng = Math.Max(TickSize, hi - lo);\n\t\t\tValues[0][0] = ((Close[0] - lo) / rng) * 100.0;\n".into();
            p.properties = int_prop("Lookback", "Ventana rango", 5, 1);
            set_params(&mut p, &[("int", "Lookback", "lookback")]);
        }

        // ======================= 6. PRICE ACTION =======================
        Formula::PinBarDetector { wick_ratio } => {
            p.defaults = format!("\t\t\t\tWickRatio = {wick_ratio};\n\t\t\t\tAddPlot(new Stroke(Brushes.ForestGreen, 3), PlotStyle.TriangleUp, \"PinBull\");\n\t\t\t\tAddPlot(new Stroke(Brushes.Crimson, 3), PlotStyle.TriangleDown, \"PinBear\");\n");
            p.on_bar_update = "\t\t\tdouble body = Math.Max(TickSize, Math.Abs(Close[0] - Open[0]));\n\t\t\tdouble upper = High[0] - Math.Max(Open[0], Close[0]);\n\t\t\tdouble lower = Math.Min(Open[0], Close[0]) - Low[0];\n\t\t\tif (lower >= body * WickRatio && upper <= body) Values[0][0] = Low[0] - TickSize * 3;\n\t\t\telse if (upper >= body * WickRatio && lower <= body) Values[1][0] = High[0] + TickSize * 3;\n".into();
            p.properties = double_prop("WickRatio", "Ratio mecha/cuerpo", "1.2", 1);
            set_params(&mut p, &[("double", "WickRatio", "wickRatio")]);
        }
        Formula::EngulfingDetector { min_body_pct } => {
            p.defaults = format!("\t\t\t\tMinBodyPct = {min_body_pct};\n\t\t\t\tAddPlot(new Stroke(Brushes.ForestGreen, 3), PlotStyle.TriangleUp, \"BullEngulf\");\n\t\t\t\tAddPlot(new Stroke(Brushes.Crimson, 3), PlotStyle.TriangleDown, \"BearEngulf\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < 1) return;\n\t\t\tdouble rng = Math.Max(TickSize, High[0] - Low[0]);\n\t\t\tdouble body = Math.Abs(Close[0] - Open[0]);\n\t\t\tif (body / rng < MinBodyPct) return;\n\t\t\tif (Close[1] < Open[1] && Close[0] > Open[0] && Open[0] <= Close[1] && Close[0] >= Open[1]) Values[0][0] = Low[0] - TickSize * 3;\n\t\t\telse if (Close[1] > Open[1] && Close[0] < Open[0] && Open[0] >= Close[1] && Close[0] <= Open[1]) Values[1][0] = High[0] + TickSize * 3;\n".into();
            p.properties = double_prop("MinBodyPct", "Cuerpo minimo (0-1)", "0.1", 1);
            set_params(&mut p, &[("double", "MinBodyPct", "minBodyPct")]);
        }
        Formula::InsideBarDetector {} => {
            p.defaults = "\t\t\t\tAddPlot(new Stroke(Brushes.DarkOrange, 3), PlotStyle.Dot, \"InsideBar\");\n".into();
            p.on_bar_update = "\t\t\tif (CurrentBar < 1) return;\n\t\t\tif (High[0] <= High[1] && Low[0] >= Low[1]) Values[0][0] = High[0] + TickSize * 3;\n".into();
        }
        Formula::OutsideBarDetector {} => {
            p.defaults = "\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 3), PlotStyle.Dot, \"OutsideBar\");\n".into();
            p.on_bar_update = "\t\t\tif (CurrentBar < 1) return;\n\t\t\tif (High[0] > High[1] && Low[0] < Low[1])\n\t\t\t{\n\t\t\t\tValues[0][0] = Close[0] >= Open[0] ? Low[0] - TickSize * 3 : High[0] + TickSize * 3;\n\t\t\t\tPlotBrushes[0][0] = Close[0] >= Open[0] ? Brushes.ForestGreen : Brushes.Crimson;\n\t\t\t}\n".into();
        }
        Formula::DojiScanner { max_body_pct } => {
            p.defaults = format!("\t\t\t\tMaxBodyPct = {max_body_pct};\n\t\t\t\tAddPlot(new Stroke(Brushes.DimGray, 3), PlotStyle.Dot, \"Doji\");\n");
            p.on_bar_update = "\t\t\tdouble rng = High[0] - Low[0];\n\t\t\tif (rng <= TickSize) return;\n\t\t\tif (Math.Abs(Close[0] - Open[0]) / rng <= MaxBodyPct) Values[0][0] = High[0] + TickSize * 3;\n".into();
            p.properties = double_prop("MaxBodyPct", "Cuerpo maximo (0-1)", "0.01", 1);
            set_params(&mut p, &[("double", "MaxBodyPct", "maxBodyPct")]);
        }
        Formula::ThreeBarPlay { atr_period } => {
            p.defaults = format!("\t\t\t\tAtrPeriod = {atr_period};\n\t\t\t\tAddPlot(new Stroke(Brushes.ForestGreen, 3), PlotStyle.TriangleUp, \"Bull3BP\");\n\t\t\t\tAddPlot(new Stroke(Brushes.Crimson, 3), PlotStyle.TriangleDown, \"Bear3BP\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < AtrPeriod + 2) return;\n\t\t\tdouble atr = ATR(AtrPeriod)[2];\n\t\t\tbool bullIgnite = (Close[2] - Open[2]) > atr * 0.9;\n\t\t\tbool bearIgnite = (Open[2] - Close[2]) > atr * 0.9;\n\t\t\tbool pause = High[1] <= High[2] && Low[1] >= Low[2];\n\t\t\tif (bullIgnite && pause && Close[0] > High[1]) Values[0][0] = Low[0] - TickSize * 3;\n\t\t\telse if (bearIgnite && pause && Close[0] < Low[1]) Values[1][0] = High[0] + TickSize * 3;\n".into();
            p.properties = int_prop("AtrPeriod", "Periodo ATR", 3, 1);
            set_params(&mut p, &[("int", "AtrPeriod", "atrPeriod")]);
        }
        Formula::FairValueGap { min_ticks } => {
            p.defaults = format!("\t\t\t\tMinTicks = {min_ticks};\n\t\t\t\tAddPlot(new Stroke(Brushes.ForestGreen, 3), PlotStyle.Dot, \"FvgBull\");\n\t\t\t\tAddPlot(new Stroke(Brushes.Crimson, 3), PlotStyle.Dot, \"FvgBear\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < 2) return;\n\t\t\tdouble minGap = MinTicks * TickSize;\n\t\t\tif (Low[0] - High[2] >= minGap) Values[0][0] = (Low[0] + High[2]) * 0.5;\n\t\t\telse if (Low[2] - High[0] >= minGap) Values[1][0] = (Low[2] + High[0]) * 0.5;\n".into();
            p.properties = int_prop("MinTicks", "Minimo ticks gap", 1, 1);
            set_params(&mut p, &[("int", "MinTicks", "minTicks")]);
        }
        Formula::OrderBlockDetector { atr_period, impulse_mult } => {
            p.fields = "\t\tprivate double lastBullOb;\n\t\tprivate double lastBearOb;\n".into();
            p.defaults = format!("\t\t\t\tAtrPeriod = {atr_period};\n\t\t\t\tImpulseMult = {impulse_mult};\n\t\t\t\tAddPlot(Brushes.ForestGreen, \"BullOB\");\n\t\t\t\tAddPlot(Brushes.Crimson, \"BearOB\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < AtrPeriod + 2) return;\n\t\t\tdouble atr = ATR(AtrPeriod)[0];\n\t\t\tif ((Close[0] - Open[0]) >= atr * ImpulseMult && Close[1] < Open[1]) lastBullOb = Open[1];\n\t\t\tif ((Open[0] - Close[0]) >= atr * ImpulseMult && Close[1] > Open[1]) lastBearOb = Open[1];\n\t\t\tif (lastBullOb > 0) Values[0][0] = lastBullOb;\n\t\t\tif (lastBearOb > 0) Values[1][0] = lastBearOb;\n".into();
            p.properties = format!("{}{}", int_prop("AtrPeriod", "Periodo ATR", 3, 1), double_prop("ImpulseMult", "Mult impulso", "1.0", 2));
            set_params(&mut p, &[("int", "AtrPeriod", "atrPeriod"), ("double", "ImpulseMult", "impulseMult")]);
        }
        Formula::BodyRatioMeter { smooth } => {
            p.fields = "\t\tprivate Series<double> rawBody;\n".into();
            p.defaults = format!("\t\t\t\tSmooth = {smooth};\n\t\t\t\tAddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, \"Body%\");\n\t\t\t\tAddLine(Brushes.Gray, 50, \"50%\");\n");
            p.data_loaded = "\t\t\t\trawBody = new Series<double>(this);\n".into();
            p.on_bar_update = "\t\t\tdouble rng = Math.Max(TickSize, High[0] - Low[0]);\n\t\t\trawBody[0] = (Math.Abs(Close[0] - Open[0]) / rng) * 100.0;\n\t\t\tValues[0][0] = Smooth > 1 ? SMA(rawBody, Smooth)[0] : rawBody[0];\n".into();
            p.properties = int_prop("Smooth", "Suavizado", 1, 1);
            set_params(&mut p, &[("int", "Smooth", "smooth")]);
        }
        Formula::WickRejectionMeter { period } => {
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tAddPlot(new Stroke(Brushes.ForestGreen, 2), PlotStyle.Bar, \"WickBias%\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Neutral\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Period) return;\n\t\t\tdouble lowW = 0.0, upW = 0.0;\n\t\t\tfor (int i = 0; i < Period; i++)\n\t\t\t{\n\t\t\t\tupW += High[i] - Math.Max(Open[i], Close[i]);\n\t\t\t\tlowW += Math.Min(Open[i], Close[i]) - Low[i];\n\t\t\t}\n\t\t\tdouble sum = upW + lowW;\n\t\t\tdouble bias = sum > 1e-9 ? ((lowW - upW) / sum) * 100.0 : 0.0;\n\t\t\tValues[0][0] = bias;\n\t\t\tPlotBrushes[0][0] = bias >= 0 ? Brushes.ForestGreen : Brushes.Crimson;\n".into();
            p.properties = int_prop("Period", "Periodo mechas", 2, 1);
            set_params(&mut p, &[("int", "Period", "period")]);
        }
        Formula::HeikinAshiSmooth { period } => {
            p.fields = "\t\tprivate Series<double> haOpen;\n\t\tprivate Series<double> haClose;\n".into();
            p.defaults = format!("\t\t\t\tPeriod = {period};\n\t\t\t\tAddPlot(Brushes.ForestGreen, \"HA Close\");\n\t\t\t\tAddPlot(Brushes.Crimson, \"HA Open\");\n");
            p.data_loaded = "\t\t\t\thaOpen = new Series<double>(this);\n\t\t\t\thaClose = new Series<double>(this);\n".into();
            p.on_bar_update = "\t\t\thaClose[0] = (Open[0] + High[0] + Low[0] + Close[0]) * 0.25;\n\t\t\thaOpen[0] = CurrentBar == 0 ? (Open[0] + Close[0]) * 0.5 : (haOpen[1] + haClose[1]) * 0.5;\n\t\t\tif (CurrentBar < Period) return;\n\t\t\tValues[0][0] = EMA(haClose, Period)[0];\n\t\t\tValues[1][0] = EMA(haOpen, Period)[0];\n".into();
            p.properties = int_prop("Period", "Suavizado EMA", 1, 1);
            set_params(&mut p, &[("int", "Period", "period")]);
        }
        Formula::MarubozuDetector { min_body_pct } => {
            p.defaults = format!("\t\t\t\tMinBodyPct = {min_body_pct};\n\t\t\t\tAddPlot(new Stroke(Brushes.ForestGreen, 3), PlotStyle.TriangleUp, \"MaruBull\");\n\t\t\t\tAddPlot(new Stroke(Brushes.Crimson, 3), PlotStyle.TriangleDown, \"MaruBear\");\n");
            p.on_bar_update = "\t\t\tdouble rng = Math.Max(TickSize, High[0] - Low[0]);\n\t\t\tdouble ratio = Math.Abs(Close[0] - Open[0]) / rng;\n\t\t\tif (ratio < MinBodyPct) return;\n\t\t\tif (Close[0] > Open[0]) Values[0][0] = Low[0] - TickSize * 3;\n\t\t\telse Values[1][0] = High[0] + TickSize * 3;\n".into();
            p.properties = double_prop("MinBodyPct", "Cuerpo minimo", "0.5", 1);
            set_params(&mut p, &[("double", "MinBodyPct", "minBodyPct")]);
        }
        Formula::StarReversalDetector { max_mid_body_pct } => {
            p.defaults = format!("\t\t\t\tMaxMidBodyPct = {max_mid_body_pct};\n\t\t\t\tAddPlot(new Stroke(Brushes.ForestGreen, 3), PlotStyle.TriangleUp, \"MorningStar\");\n\t\t\t\tAddPlot(new Stroke(Brushes.Crimson, 3), PlotStyle.TriangleDown, \"EveningStar\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < 2) return;\n\t\t\tdouble midRng = Math.Max(TickSize, High[1] - Low[1]);\n\t\t\tbool smallMid = Math.Abs(Close[1] - Open[1]) / midRng <= MaxMidBodyPct;\n\t\t\tif (!smallMid) return;\n\t\t\tif (Close[2] < Open[2] && Close[0] > Open[0] && Close[0] > (Open[2] + Close[2]) * 0.5) Values[0][0] = Low[0] - TickSize * 3;\n\t\t\telse if (Close[2] > Open[2] && Close[0] < Open[0] && Close[0] < (Open[2] + Close[2]) * 0.5) Values[1][0] = High[0] + TickSize * 3;\n".into();
            p.properties = double_prop("MaxMidBodyPct", "Cuerpo vela central max", "0.05", 1);
            set_params(&mut p, &[("double", "MaxMidBodyPct", "maxMidBodyPct")]);
        }
        Formula::TweezerDetector { tolerance_ticks } => {
            p.defaults = format!("\t\t\t\tToleranceTicks = {tolerance_ticks};\n\t\t\t\tAddPlot(new Stroke(Brushes.ForestGreen, 3), PlotStyle.Dot, \"TweezerBottom\");\n\t\t\t\tAddPlot(new Stroke(Brushes.Crimson, 3), PlotStyle.Dot, \"TweezerTop\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < 1) return;\n\t\t\tdouble tol = ToleranceTicks * TickSize;\n\t\t\tif (Close[1] < Open[1] && Close[0] > Open[0] && Math.Abs(Low[0] - Low[1]) <= tol) Values[0][0] = Low[0] - TickSize * 3;\n\t\t\telse if (Close[1] > Open[1] && Close[0] < Open[0] && Math.Abs(High[0] - High[1]) <= tol) Values[1][0] = High[0] + TickSize * 3;\n".into();
            p.properties = int_prop("ToleranceTicks", "Tolerancia en ticks", 0, 1);
            set_params(&mut p, &[("int", "ToleranceTicks", "toleranceTicks")]);
        }
        Formula::ConsecutiveBarsCounter {} => {
            p.fields = "\t\tprivate int streak;\n".into();
            p.defaults = "\t\t\t\tAddPlot(new Stroke(Brushes.ForestGreen, 2), PlotStyle.Bar, \"Streak\");\n\t\t\t\tAddLine(Brushes.Gray, 0, \"Cero\");\n".into();
            p.on_bar_update = "\t\t\tif (Close[0] > Open[0]) streak = streak > 0 ? streak + 1 : 1;\n\t\t\telse if (Close[0] < Open[0]) streak = streak < 0 ? streak - 1 : -1;\n\t\t\telse streak = 0;\n\t\t\tValues[0][0] = streak;\n\t\t\tPlotBrushes[0][0] = streak >= 0 ? Brushes.ForestGreen : Brushes.Crimson;\n".into();
        }
        Formula::BreakoutBarDetector { lookback } => {
            p.defaults = format!("\t\t\t\tLookback = {lookback};\n\t\t\t\tAddPlot(new Stroke(Brushes.ForestGreen, 3), PlotStyle.TriangleUp, \"BreakUp\");\n\t\t\t\tAddPlot(new Stroke(Brushes.Crimson, 3), PlotStyle.TriangleDown, \"BreakDn\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Lookback + 1) return;\n\t\t\tif (Close[0] > MAX(High, Lookback)[1]) Values[0][0] = Low[0] - TickSize * 3;\n\t\t\telse if (Close[0] < MIN(Low, Lookback)[1]) Values[1][0] = High[0] + TickSize * 3;\n".into();
            p.properties = int_prop("Lookback", "Barras ruptura", 3, 1);
            set_params(&mut p, &[("int", "Lookback", "lookback")]);
        }
        Formula::PullbackDepth { lookback } => {
            p.defaults = format!("\t\t\t\tLookback = {lookback};\n\t\t\t\tAddPlot(Brushes.RoyalBlue, \"Pullback%\");\n\t\t\t\tAddLine(Brushes.DarkOrange, 50, \"50%\");\n\t\t\t\tAddLine(Brushes.Crimson, 61.8, \"61.8%\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Lookback) return;\n\t\t\tdouble hi = MAX(High, Lookback)[0];\n\t\t\tdouble lo = MIN(Low, Lookback)[0];\n\t\t\tdouble rng = Math.Max(TickSize, hi - lo);\n\t\t\tValues[0][0] = ((hi - Close[0]) / rng) * 100.0;\n".into();
            p.properties = int_prop("Lookback", "Ventana swing", 5, 1);
            set_params(&mut p, &[("int", "Lookback", "lookback")]);
        }
        Formula::ImpulseWaveDetector { atr_period, mult } => {
            p.defaults = format!("\t\t\t\tAtrPeriod = {atr_period};\n\t\t\t\tMultiplier = {mult};\n\t\t\t\tAddPlot(new Stroke(Brushes.ForestGreen, 3), PlotStyle.TriangleUp, \"ImpBull\");\n\t\t\t\tAddPlot(new Stroke(Brushes.Crimson, 3), PlotStyle.TriangleDown, \"ImpBear\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < AtrPeriod) return;\n\t\t\tdouble body = Math.Abs(Close[0] - Open[0]);\n\t\t\tif (body < ATR(AtrPeriod)[0] * Multiplier) return;\n\t\t\tif (Close[0] > Open[0]) Values[0][0] = Low[0] - TickSize * 3;\n\t\t\telse Values[1][0] = High[0] + TickSize * 3;\n".into();
            p.properties = format!("{}{}", int_prop("AtrPeriod", "Periodo ATR", 3, 1), double_prop("Multiplier", "Mult ATR", "1.0", 2));
            set_params(&mut p, &[("int", "AtrPeriod", "atrPeriod"), ("double", "Multiplier", "multiplier")]);
        }
        Formula::LiquiditySweep { lookback } => {
            p.defaults = format!("\t\t\t\tLookback = {lookback};\n\t\t\t\tAddPlot(new Stroke(Brushes.ForestGreen, 3), PlotStyle.TriangleUp, \"SweepLow\");\n\t\t\t\tAddPlot(new Stroke(Brushes.Crimson, 3), PlotStyle.TriangleDown, \"SweepHigh\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Lookback + 1) return;\n\t\t\tdouble prevH = MAX(High, Lookback)[1];\n\t\t\tdouble prevL = MIN(Low, Lookback)[1];\n\t\t\tif (Low[0] < prevL && Close[0] > prevL) Values[0][0] = Low[0] - TickSize * 4;\n\t\t\telse if (High[0] > prevH && Close[0] < prevH) Values[1][0] = High[0] + TickSize * 4;\n".into();
            p.properties = int_prop("Lookback", "Ventana liquidez", 5, 1);
            set_params(&mut p, &[("int", "Lookback", "lookback")]);
        }
        Formula::MicroDoubleDetector { lookback, tolerance_ticks } => {
            p.defaults = format!("\t\t\t\tLookback = {lookback};\n\t\t\t\tToleranceTicks = {tolerance_ticks};\n\t\t\t\tAddPlot(new Stroke(Brushes.ForestGreen, 3), PlotStyle.Dot, \"DoubleLow\");\n\t\t\t\tAddPlot(new Stroke(Brushes.Crimson, 3), PlotStyle.Dot, \"DoubleHigh\");\n");
            p.on_bar_update = "\t\t\tif (CurrentBar < Lookback + 2) return;\n\t\t\tdouble tol = ToleranceTicks * TickSize;\n\t\t\tdouble hi = MAX(High, Lookback)[2];\n\t\t\tdouble lo = MIN(Low, Lookback)[2];\n\t\t\tif (Math.Abs(Low[0] - lo) <= tol && Close[0] > Open[0]) Values[0][0] = Low[0] - TickSize * 3;\n\t\t\telse if (Math.Abs(High[0] - hi) <= tol && Close[0] < Open[0]) Values[1][0] = High[0] + TickSize * 3;\n".into();
            p.properties = format!("{}{}", int_prop("Lookback", "Ventana", 3, 1), int_prop("ToleranceTicks", "Tolerancia ticks", 1, 2));
            set_params(&mut p, &[("int", "Lookback", "lookback"), ("int", "ToleranceTicks", "toleranceTicks")]);
        }
        _ => unreachable!(),
    }
    p
}
