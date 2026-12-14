// RCC Compresión Inside Bars para NinjaTrader 8.
// Categoria: Volatilidad | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccInsideBarRange : Indicator
	{
		private int streak;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Compresión Inside Bars";
				Description = "Cuenta barras internas consecutivas para detectar acumulaciones antes de ruptura. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				MinBars = 2;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, "InsideCount");
				AddLine(Brushes.Crimson, 2, "Compresion");
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar < 1) return;
			if (High[0] <= High[1] && Low[0] >= Low[1]) streak++;
			else streak = 0;
			Values[0][0] = streak;
			PlotBrushes[0][0] = streak >= MinBars ? Brushes.Crimson : Brushes.SteelBlue;
		}

		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Minimo barras internas", Order = 1, GroupName = "Parametros")]
		public int MinBars { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccInsideBarRange[] cacheRccInsideBarRange;
		public RccInsideBarRange RccInsideBarRange(int minBars)
		{
			return RccInsideBarRange(Input, minBars);
		}

		public RccInsideBarRange RccInsideBarRange(ISeries<double> input, int minBars)
		{
			if (cacheRccInsideBarRange != null)
				for (int idx = 0; idx < cacheRccInsideBarRange.Length; idx++)
					if (cacheRccInsideBarRange[idx] != null && cacheRccInsideBarRange[idx].MinBars == minBars && cacheRccInsideBarRange[idx].EqualsInput(input))
						return cacheRccInsideBarRange[idx];
			return CacheIndicator<RccInsideBarRange>(new RccInsideBarRange() { MinBars = minBars }, input, ref cacheRccInsideBarRange);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccInsideBarRange RccInsideBarRange(int minBars)
		{
			return indicator.RccInsideBarRange(Input, minBars);
		}

		public Indicators.RccInsideBarRange RccInsideBarRange(ISeries<double> input, int minBars)
		{
			return indicator.RccInsideBarRange(input, minBars);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccInsideBarRange RccInsideBarRange(int minBars)
		{
			return indicator.RccInsideBarRange(Input, minBars);
		}

		public Indicators.RccInsideBarRange RccInsideBarRange(ISeries<double> input, int minBars)
		{
			return indicator.RccInsideBarRange(input, minBars);
		}
	}
}
#endregion
