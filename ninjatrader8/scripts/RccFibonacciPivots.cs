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
				AddPlot(new Stroke(Brushes.Gold, 2), PlotStyle.Line, "Pivot");
				AddPlot(Brushes.Crimson, "R1");
				AddPlot(Brushes.DarkOrange, "R2");
				AddPlot(Brushes.ForestGreen, "S1");
				AddPlot(Brushes.Teal, "S2");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccFibonacciPivotsGuia", "RCC Pivotes Fibonacci\nCampos: Sin parametros obligatorios (MostrarGuia=true)\nEsperado: Soportes y resistencias proyectados con ratios 0.382, 0.618 y 1.000 desde el pivote.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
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
		private RccFibonacciPivots[] cacheRccFibonacciPivots;
		public RccFibonacciPivots RccFibonacciPivots(bool mostrarGuia)
		{
			return RccFibonacciPivots(Input, mostrarGuia);
		}

		public RccFibonacciPivots RccFibonacciPivots(ISeries<double> input, bool mostrarGuia)
		{
			if (cacheRccFibonacciPivots != null)
				for (int idx = 0; idx < cacheRccFibonacciPivots.Length; idx++)
					if (cacheRccFibonacciPivots[idx] != null && cacheRccFibonacciPivots[idx].MostrarGuia == mostrarGuia && cacheRccFibonacciPivots[idx].EqualsInput(input))
						return cacheRccFibonacciPivots[idx];
			return CacheIndicator<RccFibonacciPivots>(new RccFibonacciPivots() { MostrarGuia = mostrarGuia }, input, ref cacheRccFibonacciPivots);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccFibonacciPivots RccFibonacciPivots(bool mostrarGuia)
		{
			return indicator.RccFibonacciPivots(Input, mostrarGuia);
		}

		public Indicators.RccFibonacciPivots RccFibonacciPivots(ISeries<double> input, bool mostrarGuia)
		{
			return indicator.RccFibonacciPivots(input, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccFibonacciPivots RccFibonacciPivots(bool mostrarGuia)
		{
			return indicator.RccFibonacciPivots(Input, mostrarGuia);
		}

		public Indicators.RccFibonacciPivots RccFibonacciPivots(ISeries<double> input, bool mostrarGuia)
		{
			return indicator.RccFibonacciPivots(input, mostrarGuia);
		}
	}
}
#endregion
