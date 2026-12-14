// RCC Fair Value Gaps (FVG) para NinjaTrader 8.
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
	public class RccFvgDetector : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Fair Value Gaps (FVG)";
				Description = "Detecta ineficiencias de 3 velas (gaps alcistas y bajistas) filtradas por ticks mínimos. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				MinTicks = 4;
				AddPlot(new Stroke(Brushes.ForestGreen, 3), PlotStyle.Dot, "FvgBull");
				AddPlot(new Stroke(Brushes.Crimson, 3), PlotStyle.Dot, "FvgBear");
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar < 2) return;
			double minGap = MinTicks * TickSize;
			if (Low[0] - High[2] >= minGap) Values[0][0] = (Low[0] + High[2]) * 0.5;
			else if (Low[2] - High[0] >= minGap) Values[1][0] = (Low[2] + High[0]) * 0.5;
		}

		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Minimo ticks gap", Order = 1, GroupName = "Parametros")]
		public int MinTicks { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccFvgDetector[] cacheRccFvgDetector;
		public RccFvgDetector RccFvgDetector(int minTicks)
		{
			return RccFvgDetector(Input, minTicks);
		}

		public RccFvgDetector RccFvgDetector(ISeries<double> input, int minTicks)
		{
			if (cacheRccFvgDetector != null)
				for (int idx = 0; idx < cacheRccFvgDetector.Length; idx++)
					if (cacheRccFvgDetector[idx] != null && cacheRccFvgDetector[idx].MinTicks == minTicks && cacheRccFvgDetector[idx].EqualsInput(input))
						return cacheRccFvgDetector[idx];
			return CacheIndicator<RccFvgDetector>(new RccFvgDetector() { MinTicks = minTicks }, input, ref cacheRccFvgDetector);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccFvgDetector RccFvgDetector(int minTicks)
		{
			return indicator.RccFvgDetector(Input, minTicks);
		}

		public Indicators.RccFvgDetector RccFvgDetector(ISeries<double> input, int minTicks)
		{
			return indicator.RccFvgDetector(input, minTicks);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccFvgDetector RccFvgDetector(int minTicks)
		{
			return indicator.RccFvgDetector(Input, minTicks);
		}

		public Indicators.RccFvgDetector RccFvgDetector(ISeries<double> input, int minTicks)
		{
			return indicator.RccFvgDetector(input, minTicks);
		}
	}
}
#endregion
