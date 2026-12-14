// RCC Distancia al VWAP (ATR) para NinjaTrader 8.
// Categoria: Volumen | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccVwapDelta : Indicator
	{
		private double cumPv;
		private double cumVol;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Distancia al VWAP (ATR)";
				Description = "Mide cuántas veces el ATR se alejó el precio respecto al VWAP de sesión. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				AtrPeriod = 14;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, "DistVWAP");
				AddLine(Brushes.Crimson, 2.0, "+2 ATR");
				AddLine(Brushes.Gray, 0, "VWAP");
				AddLine(Brushes.ForestGreen, -2.0, "-2 ATR");
			}
		}

		protected override void OnBarUpdate()
		{
			if (Bars.IsFirstBarOfSession || CurrentBar == 0) { cumPv = 0; cumVol = 0; }
			double tp = (High[0] + Low[0] + Close[0]) / 3.0;
			double v = Math.Max(1.0, Volume[0]);
			cumPv += tp * v; cumVol += v;
			if (CurrentBar < AtrPeriod) return;
			double vwap = cumPv / cumVol;
			double d = (Close[0] - vwap) / Math.Max(TickSize, ATR(AtrPeriod)[0]);
			Values[0][0] = d;
			PlotBrushes[0][0] = d >= 0 ? Brushes.ForestGreen : Brushes.Crimson;
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo ATR", Order = 1, GroupName = "Parametros")]
		public int AtrPeriod { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccVwapDelta[] cacheRccVwapDelta;
		public RccVwapDelta RccVwapDelta(int atrPeriod)
		{
			return RccVwapDelta(Input, atrPeriod);
		}

		public RccVwapDelta RccVwapDelta(ISeries<double> input, int atrPeriod)
		{
			if (cacheRccVwapDelta != null)
				for (int idx = 0; idx < cacheRccVwapDelta.Length; idx++)
					if (cacheRccVwapDelta[idx] != null && cacheRccVwapDelta[idx].AtrPeriod == atrPeriod && cacheRccVwapDelta[idx].EqualsInput(input))
						return cacheRccVwapDelta[idx];
			return CacheIndicator<RccVwapDelta>(new RccVwapDelta() { AtrPeriod = atrPeriod }, input, ref cacheRccVwapDelta);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccVwapDelta RccVwapDelta(int atrPeriod)
		{
			return indicator.RccVwapDelta(Input, atrPeriod);
		}

		public Indicators.RccVwapDelta RccVwapDelta(ISeries<double> input, int atrPeriod)
		{
			return indicator.RccVwapDelta(input, atrPeriod);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccVwapDelta RccVwapDelta(int atrPeriod)
		{
			return indicator.RccVwapDelta(Input, atrPeriod);
		}

		public Indicators.RccVwapDelta RccVwapDelta(ISeries<double> input, int atrPeriod)
		{
			return indicator.RccVwapDelta(input, atrPeriod);
		}
	}
}
#endregion
