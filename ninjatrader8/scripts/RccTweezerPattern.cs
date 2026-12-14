// RCC Patrón Pinzas (Tweezer) para NinjaTrader 8.
// Categoria: Velas | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccTweezerPattern : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Patrón Pinzas (Tweezer)";
				Description = "Señala techos o suelos gemelos con extremos separados por muy pocos ticks. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				ToleranceTicks = 2;
				AddPlot(new Stroke(Brushes.ForestGreen, 3), PlotStyle.Dot, "TweezerBottom");
				AddPlot(new Stroke(Brushes.Crimson, 3), PlotStyle.Dot, "TweezerTop");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccTweezerPatternGuia", "RCC Patrón Pinzas (Tweezer)\nCampos: Tolerancia en ticks=2\nEsperado: Señala techos o suelos gemelos con extremos separados por muy pocos ticks.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < 1) return;
			double tol = ToleranceTicks * TickSize;
			if (Close[1] < Open[1] && Close[0] > Open[0] && Math.Abs(Low[0] - Low[1]) <= tol) Values[0][0] = Low[0] - TickSize * 3;
			else if (Close[1] > Open[1] && Close[0] < Open[0] && Math.Abs(High[0] - High[1]) <= tol) Values[1][0] = High[0] + TickSize * 3;
		}

		[NinjaScriptProperty]
		[Range(0, int.MaxValue)]
		[Display(Name = "Tolerancia en ticks", Order = 1, GroupName = "Parametros")]
		public int ToleranceTicks { get; set; }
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
		private RccTweezerPattern[] cacheRccTweezerPattern;
		public RccTweezerPattern RccTweezerPattern(int toleranceTicks, bool mostrarGuia)
		{
			return RccTweezerPattern(Input, toleranceTicks, mostrarGuia);
		}

		public RccTweezerPattern RccTweezerPattern(ISeries<double> input, int toleranceTicks, bool mostrarGuia)
		{
			if (cacheRccTweezerPattern != null)
				for (int idx = 0; idx < cacheRccTweezerPattern.Length; idx++)
					if (cacheRccTweezerPattern[idx] != null && cacheRccTweezerPattern[idx].ToleranceTicks == toleranceTicks && cacheRccTweezerPattern[idx].MostrarGuia == mostrarGuia && cacheRccTweezerPattern[idx].EqualsInput(input))
						return cacheRccTweezerPattern[idx];
			return CacheIndicator<RccTweezerPattern>(new RccTweezerPattern() { ToleranceTicks = toleranceTicks, MostrarGuia = mostrarGuia }, input, ref cacheRccTweezerPattern);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccTweezerPattern RccTweezerPattern(int toleranceTicks, bool mostrarGuia)
		{
			return indicator.RccTweezerPattern(Input, toleranceTicks, mostrarGuia);
		}

		public Indicators.RccTweezerPattern RccTweezerPattern(ISeries<double> input, int toleranceTicks, bool mostrarGuia)
		{
			return indicator.RccTweezerPattern(input, toleranceTicks, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccTweezerPattern RccTweezerPattern(int toleranceTicks, bool mostrarGuia)
		{
			return indicator.RccTweezerPattern(Input, toleranceTicks, mostrarGuia);
		}

		public Indicators.RccTweezerPattern RccTweezerPattern(ISeries<double> input, int toleranceTicks, bool mostrarGuia)
		{
			return indicator.RccTweezerPattern(input, toleranceTicks, mostrarGuia);
		}
	}
}
#endregion
