// RCC Contador Cruces VWAP para NinjaTrader 8.
// Categoria: Multi-Mercado | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccVwapCrossCounter : Indicator
	{
		private double cumPv, cumVol, prevVwap;
		private int crosses;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Contador Cruces VWAP";
				Description = "Cuenta cruces del VWAP en la sesión: muchos cruces advierten día lateral (chop). No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 1;
				Multiplier = 1;
				AddPlot(Brushes.DarkOrange, "Crosses");
				AddLine(Brushes.Crimson, 6, "Chop");
			}
		}

		protected override void OnBarUpdate()
		{
			if (Bars.IsFirstBarOfSession || CurrentBar == 0) { cumPv = 0; cumVol = 0; crosses = 0; prevVwap = Close[0]; }
			double tp = (High[0] + Low[0] + Close[0]) / 3.0;
			double v = Math.Max(1.0, Volume[0]);
			cumPv += tp * v; cumVol += v;
			double vwap = cumPv / cumVol;
			if (CurrentBar > 0 && ((Close[1] < prevVwap && Close[0] > vwap) || (Close[1] > prevVwap && Close[0] < vwap))) crosses++;
			prevVwap = vwap;
			Values[0][0] = crosses;
		}

		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Periodo", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(0.1, double.MaxValue)]
		[Display(Name = "Factor", Order = 2, GroupName = "Parametros")]
		public double Multiplier { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccVwapCrossCounter[] cacheRccVwapCrossCounter;
		public RccVwapCrossCounter RccVwapCrossCounter(int period, double multiplier)
		{
			return RccVwapCrossCounter(Input, period, multiplier);
		}

		public RccVwapCrossCounter RccVwapCrossCounter(ISeries<double> input, int period, double multiplier)
		{
			if (cacheRccVwapCrossCounter != null)
				for (int idx = 0; idx < cacheRccVwapCrossCounter.Length; idx++)
					if (cacheRccVwapCrossCounter[idx] != null && cacheRccVwapCrossCounter[idx].Period == period && Math.Abs(cacheRccVwapCrossCounter[idx].Multiplier - multiplier) < 1e-9 && cacheRccVwapCrossCounter[idx].EqualsInput(input))
						return cacheRccVwapCrossCounter[idx];
			return CacheIndicator<RccVwapCrossCounter>(new RccVwapCrossCounter() { Period = period, Multiplier = multiplier }, input, ref cacheRccVwapCrossCounter);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccVwapCrossCounter RccVwapCrossCounter(int period, double multiplier)
		{
			return indicator.RccVwapCrossCounter(Input, period, multiplier);
		}

		public Indicators.RccVwapCrossCounter RccVwapCrossCounter(ISeries<double> input, int period, double multiplier)
		{
			return indicator.RccVwapCrossCounter(input, period, multiplier);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccVwapCrossCounter RccVwapCrossCounter(int period, double multiplier)
		{
			return indicator.RccVwapCrossCounter(Input, period, multiplier);
		}

		public Indicators.RccVwapCrossCounter RccVwapCrossCounter(ISeries<double> input, int period, double multiplier)
		{
			return indicator.RccVwapCrossCounter(input, period, multiplier);
		}
	}
}
#endregion
