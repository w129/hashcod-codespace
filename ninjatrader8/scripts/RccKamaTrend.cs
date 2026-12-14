// RCC KAMA Adaptativa para NinjaTrader 8.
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
	public class RccKamaTrend : Indicator
	{
		private Series<double> kama;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC KAMA Adaptativa";
				Description = "Media adaptativa de Kaufman que frena en lateral y acelera cuando hay tendencia direccional. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				ErPeriod = 10;
				FastPeriod = 2;
				SlowPeriod = 30;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, "KAMA");
				MostrarGuia = true;
			}
			else if (State == State.DataLoaded)
			{
				kama = new Series<double>(this);
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccKamaTrendGuia", "RCC KAMA Adaptativa\nCampos: Periodo eficiencia=10 | Constante rapida=2 | Constante lenta=30\nEsperado: Media adaptativa de Kaufman que frena en lateral y acelera cuando hay tendencia direccional.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < ErPeriod + 1) { kama[0] = Close[0]; Values[0][0] = Close[0]; return; }
			double change = Math.Abs(Close[0] - Close[ErPeriod]);
			double volatility = 0.0;
			for (int i = 0; i < ErPeriod; i++) volatility += Math.Abs(Close[i] - Close[i + 1]);
			double er = volatility > 1e-9 ? change / volatility : 0.0;
			double fastSc = 2.0 / (FastPeriod + 1.0);
			double slowSc = 2.0 / (SlowPeriod + 1.0);
			double sc = Math.Pow(er * (fastSc - slowSc) + slowSc, 2.0);
			kama[0] = kama[1] + sc * (Close[0] - kama[1]);
			Values[0][0] = kama[0];
			PlotBrushes[0][0] = kama[0] >= kama[1] ? Brushes.ForestGreen : Brushes.Crimson;
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo eficiencia", Order = 1, GroupName = "Parametros")]
		public int ErPeriod { get; set; }
		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Constante rapida", Order = 2, GroupName = "Parametros")]
		public int FastPeriod { get; set; }
		[NinjaScriptProperty]
		[Range(5, int.MaxValue)]
		[Display(Name = "Constante lenta", Order = 3, GroupName = "Parametros")]
		public int SlowPeriod { get; set; }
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
		private RccKamaTrend[] cacheRccKamaTrend;
		public RccKamaTrend RccKamaTrend(int erPeriod, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return RccKamaTrend(Input, erPeriod, fastPeriod, slowPeriod, mostrarGuia);
		}

		public RccKamaTrend RccKamaTrend(ISeries<double> input, int erPeriod, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			if (cacheRccKamaTrend != null)
				for (int idx = 0; idx < cacheRccKamaTrend.Length; idx++)
					if (cacheRccKamaTrend[idx] != null && cacheRccKamaTrend[idx].ErPeriod == erPeriod && cacheRccKamaTrend[idx].FastPeriod == fastPeriod && cacheRccKamaTrend[idx].SlowPeriod == slowPeriod && cacheRccKamaTrend[idx].MostrarGuia == mostrarGuia && cacheRccKamaTrend[idx].EqualsInput(input))
						return cacheRccKamaTrend[idx];
			return CacheIndicator<RccKamaTrend>(new RccKamaTrend() { ErPeriod = erPeriod, FastPeriod = fastPeriod, SlowPeriod = slowPeriod, MostrarGuia = mostrarGuia }, input, ref cacheRccKamaTrend);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccKamaTrend RccKamaTrend(int erPeriod, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccKamaTrend(Input, erPeriod, fastPeriod, slowPeriod, mostrarGuia);
		}

		public Indicators.RccKamaTrend RccKamaTrend(ISeries<double> input, int erPeriod, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccKamaTrend(input, erPeriod, fastPeriod, slowPeriod, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccKamaTrend RccKamaTrend(int erPeriod, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccKamaTrend(Input, erPeriod, fastPeriod, slowPeriod, mostrarGuia);
		}

		public Indicators.RccKamaTrend RccKamaTrend(ISeries<double> input, int erPeriod, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccKamaTrend(input, erPeriod, fastPeriod, slowPeriod, mostrarGuia);
		}
	}
}
#endregion
