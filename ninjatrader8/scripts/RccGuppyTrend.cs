// RCC Diferencial Guppy para NinjaTrader 8.
// Categoria: Tendencia | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccGuppyTrend : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Diferencial Guppy";
				Description = "Mide la compresión y expansión entre medias rápidas de traders y lentas de inversores. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				FastPeriod = 10;
				SlowPeriod = 45;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, "GuppySpread");
				AddLine(Brushes.Gray, 0, "Cero");
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar < SlowPeriod + 15) return;
			double shortAvg = (EMA(FastPeriod)[0] + EMA(FastPeriod + 3)[0] + EMA(FastPeriod + 6)[0]) / 3.0;
			double longAvg = (EMA(SlowPeriod)[0] + EMA(SlowPeriod + 5)[0] + EMA(SlowPeriod + 10)[0]) / 3.0;
			double diff = shortAvg - longAvg;
			Values[0][0] = diff;
			PlotBrushes[0][0] = diff >= 0 ? Brushes.ForestGreen : Brushes.Crimson;
		}

		[NinjaScriptProperty]
		[Range(3, int.MaxValue)]
		[Display(Name = "Base rapida", Order = 1, GroupName = "Parametros")]
		public int FastPeriod { get; set; }
		[NinjaScriptProperty]
		[Range(15, int.MaxValue)]
		[Display(Name = "Base lenta", Order = 2, GroupName = "Parametros")]
		public int SlowPeriod { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccGuppyTrend[] cacheRccGuppyTrend;
		public RccGuppyTrend RccGuppyTrend(int fastPeriod, int slowPeriod)
		{
			return RccGuppyTrend(Input, fastPeriod, slowPeriod);
		}

		public RccGuppyTrend RccGuppyTrend(ISeries<double> input, int fastPeriod, int slowPeriod)
		{
			if (cacheRccGuppyTrend != null)
				for (int idx = 0; idx < cacheRccGuppyTrend.Length; idx++)
					if (cacheRccGuppyTrend[idx] != null && cacheRccGuppyTrend[idx].FastPeriod == fastPeriod && cacheRccGuppyTrend[idx].SlowPeriod == slowPeriod && cacheRccGuppyTrend[idx].EqualsInput(input))
						return cacheRccGuppyTrend[idx];
			return CacheIndicator<RccGuppyTrend>(new RccGuppyTrend() { FastPeriod = fastPeriod, SlowPeriod = slowPeriod }, input, ref cacheRccGuppyTrend);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccGuppyTrend RccGuppyTrend(int fastPeriod, int slowPeriod)
		{
			return indicator.RccGuppyTrend(Input, fastPeriod, slowPeriod);
		}

		public Indicators.RccGuppyTrend RccGuppyTrend(ISeries<double> input, int fastPeriod, int slowPeriod)
		{
			return indicator.RccGuppyTrend(input, fastPeriod, slowPeriod);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccGuppyTrend RccGuppyTrend(int fastPeriod, int slowPeriod)
		{
			return indicator.RccGuppyTrend(Input, fastPeriod, slowPeriod);
		}

		public Indicators.RccGuppyTrend RccGuppyTrend(ISeries<double> input, int fastPeriod, int slowPeriod)
		{
			return indicator.RccGuppyTrend(input, fastPeriod, slowPeriod);
		}
	}
}
#endregion
