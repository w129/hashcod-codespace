// RCC Medidor de Drawdown para NinjaTrader 8.
// Categoria: Riesgo | Generado y validado con esquema tipado Serde (serde-rs/serde).
// Copia este archivo en Documentos\NinjaTrader 8\bin\Custom\Indicators\ y compila con F5.
// Solo analisis y dibujo sobre el grafico. No envia ordenes.
#region Using declarations
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using System.Globalization;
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
{
	public class RccDrawdownMeter : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Medidor de Drawdown";
				Description = "Calcula en porcentaje la caída desde el máximo móvil de N barras sobre el precio. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Lookback = 50;
				AddPlot(new Stroke(Brushes.Crimson, 2), PlotStyle.Line, "Drawdown%");
				AddLine(Brushes.Gray, 0, "Maximo");
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar < Lookback) return;
			double peak = MAX(High, Lookback)[0];
			Values[0][0] = peak > 1e-9 ? ((Close[0] - peak) / peak) * 100.0 : 0.0;
		}

		[NinjaScriptProperty]
		[Range(5, int.MaxValue)]
		[Display(Name = "Ventana pico", Order = 1, GroupName = "Parametros")]
		public int Lookback { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccDrawdownMeter[] cacheRccDrawdownMeter;
		public RccDrawdownMeter RccDrawdownMeter(int lookback)
		{
			return RccDrawdownMeter(Input, lookback);
		}

		public RccDrawdownMeter RccDrawdownMeter(ISeries<double> input, int lookback)
		{
			if (cacheRccDrawdownMeter != null)
				for (int idx = 0; idx < cacheRccDrawdownMeter.Length; idx++)
					if (cacheRccDrawdownMeter[idx] != null && cacheRccDrawdownMeter[idx].Lookback == lookback && cacheRccDrawdownMeter[idx].EqualsInput(input))
						return cacheRccDrawdownMeter[idx];
			return CacheIndicator<RccDrawdownMeter>(new RccDrawdownMeter() { Lookback = lookback }, input, ref cacheRccDrawdownMeter);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccDrawdownMeter RccDrawdownMeter(int lookback)
		{
			return indicator.RccDrawdownMeter(Input, lookback);
		}

		public Indicators.RccDrawdownMeter RccDrawdownMeter(ISeries<double> input, int lookback)
		{
			return indicator.RccDrawdownMeter(input, lookback);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccDrawdownMeter RccDrawdownMeter(int lookback)
		{
			return indicator.RccDrawdownMeter(Input, lookback);
		}

		public Indicators.RccDrawdownMeter RccDrawdownMeter(ISeries<double> input, int lookback)
		{
			return indicator.RccDrawdownMeter(input, lookback);
		}
	}
}
#endregion
