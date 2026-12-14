// RCC SuperTrend ATR para NinjaTrader 8.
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
	public class RccSuperTrend : Indicator
	{
		private Series<double> upperBand;
		private Series<double> lowerBand;
		private Series<int> trendDir;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC SuperTrend ATR";
				Description = "Línea dinámica de tendencia basada en ATR con cambio automático alcista/bajista. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				AtrPeriod = 10;
				Multiplier = 3;
				AddPlot(new Stroke(Brushes.ForestGreen, 2), PlotStyle.Line, "SuperTrend");
				MostrarGuia = true;
			}
			else if (State == State.DataLoaded)
			{
				upperBand = new Series<double>(this);
				lowerBand = new Series<double>(this);
				trendDir = new Series<int>(this);
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccSuperTrendGuia", "RCC SuperTrend ATR\nCampos: Periodo ATR=10 | Multiplicador ATR=3\nEsperado: Línea dinámica de tendencia basada en ATR con cambio automático alcista/bajista.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < AtrPeriod + 1) { trendDir[0] = 1; return; }
			double hl2 = (High[0] + Low[0]) * 0.5;
			double atr = ATR(AtrPeriod)[0];
			double basicUpper = hl2 + Multiplier * atr;
			double basicLower = hl2 - Multiplier * atr;
			upperBand[0] = (basicUpper < upperBand[1] || Close[1] > upperBand[1]) ? basicUpper : upperBand[1];
			lowerBand[0] = (basicLower > lowerBand[1] || Close[1] < lowerBand[1]) ? basicLower : lowerBand[1];
			int prevDir = trendDir[1] == 0 ? 1 : trendDir[1];
			if (prevDir == 1 && Close[0] < lowerBand[0]) trendDir[0] = -1;
			else if (prevDir == -1 && Close[0] > upperBand[0]) trendDir[0] = 1;
			else trendDir[0] = prevDir;
			Values[0][0] = trendDir[0] == 1 ? lowerBand[0] : upperBand[0];
			PlotBrushes[0][0] = trendDir[0] == 1 ? Brushes.ForestGreen : Brushes.Crimson;
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo ATR", Order = 1, GroupName = "Parametros")]
		public int AtrPeriod { get; set; }
		[NinjaScriptProperty]
		[Range(0.5, double.MaxValue)]
		[Display(Name = "Multiplicador ATR", Order = 2, GroupName = "Parametros")]
		public double Multiplier { get; set; }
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
		private RccSuperTrend[] cacheRccSuperTrend;
		public RccSuperTrend RccSuperTrend(int atrPeriod, double multiplier, bool mostrarGuia)
		{
			return RccSuperTrend(Input, atrPeriod, multiplier, mostrarGuia);
		}

		public RccSuperTrend RccSuperTrend(ISeries<double> input, int atrPeriod, double multiplier, bool mostrarGuia)
		{
			if (cacheRccSuperTrend != null)
				for (int idx = 0; idx < cacheRccSuperTrend.Length; idx++)
					if (cacheRccSuperTrend[idx] != null && cacheRccSuperTrend[idx].AtrPeriod == atrPeriod && Math.Abs(cacheRccSuperTrend[idx].Multiplier - multiplier) < 1e-9 && cacheRccSuperTrend[idx].MostrarGuia == mostrarGuia && cacheRccSuperTrend[idx].EqualsInput(input))
						return cacheRccSuperTrend[idx];
			return CacheIndicator<RccSuperTrend>(new RccSuperTrend() { AtrPeriod = atrPeriod, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccSuperTrend);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccSuperTrend RccSuperTrend(int atrPeriod, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSuperTrend(Input, atrPeriod, multiplier, mostrarGuia);
		}

		public Indicators.RccSuperTrend RccSuperTrend(ISeries<double> input, int atrPeriod, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSuperTrend(input, atrPeriod, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccSuperTrend RccSuperTrend(int atrPeriod, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSuperTrend(Input, atrPeriod, multiplier, mostrarGuia);
		}

		public Indicators.RccSuperTrend RccSuperTrend(ISeries<double> input, int atrPeriod, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSuperTrend(input, atrPeriod, multiplier, mostrarGuia);
		}
	}
}
#endregion
