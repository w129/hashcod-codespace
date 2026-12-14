// RCC Velas Envolventes para NinjaTrader 8.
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
	public class RccEngulfing : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Velas Envolventes";
				Description = "Señala patrones Bullish y Bearish Engulfing con cuerpo real significativo. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				MinBodyPct = 0.55;
				AddPlot(new Stroke(Brushes.ForestGreen, 3), PlotStyle.TriangleUp, "BullEngulf");
				AddPlot(new Stroke(Brushes.Crimson, 3), PlotStyle.TriangleDown, "BearEngulf");
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar < 1) return;
			double rng = Math.Max(TickSize, High[0] - Low[0]);
			double body = Math.Abs(Close[0] - Open[0]);
			if (body / rng < MinBodyPct) return;
			if (Close[1] < Open[1] && Close[0] > Open[0] && Open[0] <= Close[1] && Close[0] >= Open[1]) Values[0][0] = Low[0] - TickSize * 3;
			else if (Close[1] > Open[1] && Close[0] < Open[0] && Open[0] >= Close[1] && Close[0] <= Open[1]) Values[1][0] = High[0] + TickSize * 3;
		}

		[NinjaScriptProperty]
		[Range(0.1, double.MaxValue)]
		[Display(Name = "Cuerpo minimo (0-1)", Order = 1, GroupName = "Parametros")]
		public double MinBodyPct { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccEngulfing[] cacheRccEngulfing;
		public RccEngulfing RccEngulfing(double minBodyPct)
		{
			return RccEngulfing(Input, minBodyPct);
		}

		public RccEngulfing RccEngulfing(ISeries<double> input, double minBodyPct)
		{
			if (cacheRccEngulfing != null)
				for (int idx = 0; idx < cacheRccEngulfing.Length; idx++)
					if (cacheRccEngulfing[idx] != null && Math.Abs(cacheRccEngulfing[idx].MinBodyPct - minBodyPct) < 1e-9 && cacheRccEngulfing[idx].EqualsInput(input))
						return cacheRccEngulfing[idx];
			return CacheIndicator<RccEngulfing>(new RccEngulfing() { MinBodyPct = minBodyPct }, input, ref cacheRccEngulfing);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccEngulfing RccEngulfing(double minBodyPct)
		{
			return indicator.RccEngulfing(Input, minBodyPct);
		}

		public Indicators.RccEngulfing RccEngulfing(ISeries<double> input, double minBodyPct)
		{
			return indicator.RccEngulfing(input, minBodyPct);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccEngulfing RccEngulfing(double minBodyPct)
		{
			return indicator.RccEngulfing(Input, minBodyPct);
		}

		public Indicators.RccEngulfing RccEngulfing(ISeries<double> input, double minBodyPct)
		{
			return indicator.RccEngulfing(input, minBodyPct);
		}
	}
}
#endregion
