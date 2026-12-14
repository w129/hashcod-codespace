// RCC Pivotes Woodie para NinjaTrader 8.
// Categoria: Estructura | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccWoodiePivots : Indicator
	{
		private double curHigh;
		private double curLow;
		private double curClose;
		private double prevHigh;
		private double prevLow;
		private double prevClose;
		private bool hasPrev;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Pivotes Woodie";
				Description = "Pivotes diarios Woodie dando doble peso al precio de cierre de la sesión previa. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				AddPlot(Brushes.Black, "Pivot");
				AddPlot(Brushes.Crimson, "R1");
				AddPlot(Brushes.DarkOrange, "R2");
				AddPlot(Brushes.ForestGreen, "S1");
				AddPlot(Brushes.Teal, "S2");
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar == 0) { curHigh = High[0]; curLow = Low[0]; curClose = Close[0]; return; }
			if (Bars.IsFirstBarOfSession)
			{
				prevHigh = curHigh; prevLow = curLow; prevClose = curClose; hasPrev = true;
				curHigh = High[0]; curLow = Low[0]; curClose = Close[0];
			}
			else
			{
				if (High[0] > curHigh) curHigh = High[0];
				if (Low[0] < curLow) curLow = Low[0];
				curClose = Close[0];
			}
			if (!hasPrev) return;
			double pp = (prevHigh + prevLow + 2.0 * prevClose) / 4.0;
			double rng = prevHigh - prevLow;
			Values[0][0] = pp;
			Values[1][0] = 2.0 * pp - prevLow;
			Values[2][0] = pp + rng;
			Values[3][0] = 2.0 * pp - prevHigh;
			Values[4][0] = pp - rng;
		}

	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccWoodiePivots[] cacheRccWoodiePivots;
		public RccWoodiePivots RccWoodiePivots()
		{
			return RccWoodiePivots(Input);
		}

		public RccWoodiePivots RccWoodiePivots(ISeries<double> input)
		{
			if (cacheRccWoodiePivots != null)
				for (int idx = 0; idx < cacheRccWoodiePivots.Length; idx++)
					if (cacheRccWoodiePivots[idx] != null && cacheRccWoodiePivots[idx].EqualsInput(input))
						return cacheRccWoodiePivots[idx];
			return CacheIndicator<RccWoodiePivots>(new RccWoodiePivots(), input, ref cacheRccWoodiePivots);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccWoodiePivots RccWoodiePivots()
		{
			return indicator.RccWoodiePivots(Input);
		}

		public Indicators.RccWoodiePivots RccWoodiePivots(ISeries<double> input)
		{
			return indicator.RccWoodiePivots(input);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccWoodiePivots RccWoodiePivots()
		{
			return indicator.RccWoodiePivots(Input);
		}

		public Indicators.RccWoodiePivots RccWoodiePivots(ISeries<double> input)
		{
			return indicator.RccWoodiePivots(input);
		}
	}
}
#endregion
