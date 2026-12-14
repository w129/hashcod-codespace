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
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccGuppyTrendGuia", "RCC Diferencial Guppy\nCampos: Base rapida=10 | Base lenta=45\nEsperado: Mide la compresión y expansión entre medias rápidas de traders y lentas de inversores.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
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
		[NinjaScriptProperty]
		[Display(Name = "Mostrar guia en grafico", Order = 99, GroupName = "Visual")]
		public bool MostrarGuia { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccGuppyTrend[] cacheRccGuppyTrend;
		public RccGuppyTrend RccGuppyTrend(int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return RccGuppyTrend(Input, fastPeriod, slowPeriod, mostrarGuia);
		}

		public RccGuppyTrend RccGuppyTrend(ISeries<double> input, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			if (cacheRccGuppyTrend != null)
				for (int idx = 0; idx < cacheRccGuppyTrend.Length; idx++)
					if (cacheRccGuppyTrend[idx] != null && cacheRccGuppyTrend[idx].FastPeriod == fastPeriod && cacheRccGuppyTrend[idx].SlowPeriod == slowPeriod && cacheRccGuppyTrend[idx].MostrarGuia == mostrarGuia && cacheRccGuppyTrend[idx].EqualsInput(input))
						return cacheRccGuppyTrend[idx];
			return CacheIndicator<RccGuppyTrend>(new RccGuppyTrend() { FastPeriod = fastPeriod, SlowPeriod = slowPeriod, MostrarGuia = mostrarGuia }, input, ref cacheRccGuppyTrend);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccGuppyTrend RccGuppyTrend(int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccGuppyTrend(Input, fastPeriod, slowPeriod, mostrarGuia);
		}

		public Indicators.RccGuppyTrend RccGuppyTrend(ISeries<double> input, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccGuppyTrend(input, fastPeriod, slowPeriod, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccGuppyTrend RccGuppyTrend(int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccGuppyTrend(Input, fastPeriod, slowPeriod, mostrarGuia);
		}

		public Indicators.RccGuppyTrend RccGuppyTrend(ISeries<double> input, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccGuppyTrend(input, fastPeriod, slowPeriod, mostrarGuia);
		}
	}
}
#endregion
