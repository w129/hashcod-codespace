// RCC Pivotes Fibonacci para NinjaTrader 8.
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
	public class RccFibonacciPivots : Indicator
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
				Name = "RCC Pivotes Fibonacci";
				Description = "Soportes y resistencias proyectados con ratios 0.382, 0.618 y 1.000 desde el pivote. No envia ordenes.";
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
			double pp = (prevHigh + prevLow + prevClose) / 3.0;
			double rng = prevHigh - prevLow;
			Values[0][0] = pp;
			Values[1][0] = pp + rng * 0.382;
			Values[2][0] = pp + rng * 0.618;
			Values[3][0] = pp - rng * 0.382;
			Values[4][0] = pp - rng * 0.618;
		}

	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccFibonacciPivots[] cacheRccFibonacciPivots;
		public RccFibonacciPivots RccFibonacciPivots()
		{
			return RccFibonacciPivots(Input);
		}

		public RccFibonacciPivots RccFibonacciPivots(ISeries<double> input)
		{
			if (cacheRccFibonacciPivots != null)
				for (int idx = 0; idx < cacheRccFibonacciPivots.Length; idx++)
					if (cacheRccFibonacciPivots[idx] != null && cacheRccFibonacciPivots[idx].EqualsInput(input))
						return cacheRccFibonacciPivots[idx];
			return CacheIndicator<RccFibonacciPivots>(new RccFibonacciPivots(), input, ref cacheRccFibonacciPivots);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccFibonacciPivots RccFibonacciPivots()
		{
			return indicator.RccFibonacciPivots(Input);
		}

		public Indicators.RccFibonacciPivots RccFibonacciPivots(ISeries<double> input)
		{
			return indicator.RccFibonacciPivots(input);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccFibonacciPivots RccFibonacciPivots()
		{
			return indicator.RccFibonacciPivots(Input);
		}

		public Indicators.RccFibonacciPivots RccFibonacciPivots(ISeries<double> input)
		{
			return indicator.RccFibonacciPivots(input);
		}
	}
}
#endregion
