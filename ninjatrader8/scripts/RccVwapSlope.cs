// RCC Pendiente del VWAP para NinjaTrader 8.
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
	public class RccVwapSlope : Indicator
	{
		private double cumPv;
		private double cumVol;
		private Series<double> vwapS;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Pendiente del VWAP";
				Description = "Mide el ritmo de inclinación del VWAP en ticks por barra para validar tendencia. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Lookback = 5;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, "VwapSlopeTicks");
				AddLine(Brushes.Gray, 0, "Cero");
				MostrarGuia = true;
			}
			else if (State == State.DataLoaded)
			{
				vwapS = new Series<double>(this);
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccVwapSlopeGuia", "RCC Pendiente del VWAP\nCampos: Barras pendiente=5\nEsperado: Mide el ritmo de inclinación del VWAP en ticks por barra para validar tendencia.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (Bars.IsFirstBarOfSession || CurrentBar == 0) { cumPv = 0; cumVol = 0; }
			double tp = (High[0] + Low[0] + Close[0]) / 3.0;
			double v = Math.Max(1.0, Volume[0]);
			cumPv += tp * v; cumVol += v;
			vwapS[0] = cumPv / cumVol;
			if (CurrentBar < Lookback) return;
			double ticks = (vwapS[0] - vwapS[Lookback]) / Math.Max(1e-9, TickSize * Lookback);
			Values[0][0] = ticks;
			PlotBrushes[0][0] = ticks >= 0 ? Brushes.ForestGreen : Brushes.Crimson;
		}

		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Barras pendiente", Order = 1, GroupName = "Parametros")]
		public int Lookback { get; set; }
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
		private RccVwapSlope[] cacheRccVwapSlope;
		public RccVwapSlope RccVwapSlope(int lookback, bool mostrarGuia)
		{
			return RccVwapSlope(Input, lookback, mostrarGuia);
		}

		public RccVwapSlope RccVwapSlope(ISeries<double> input, int lookback, bool mostrarGuia)
		{
			if (cacheRccVwapSlope != null)
				for (int idx = 0; idx < cacheRccVwapSlope.Length; idx++)
					if (cacheRccVwapSlope[idx] != null && cacheRccVwapSlope[idx].Lookback == lookback && cacheRccVwapSlope[idx].MostrarGuia == mostrarGuia && cacheRccVwapSlope[idx].EqualsInput(input))
						return cacheRccVwapSlope[idx];
			return CacheIndicator<RccVwapSlope>(new RccVwapSlope() { Lookback = lookback, MostrarGuia = mostrarGuia }, input, ref cacheRccVwapSlope);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccVwapSlope RccVwapSlope(int lookback, bool mostrarGuia)
		{
			return indicator.RccVwapSlope(Input, lookback, mostrarGuia);
		}

		public Indicators.RccVwapSlope RccVwapSlope(ISeries<double> input, int lookback, bool mostrarGuia)
		{
			return indicator.RccVwapSlope(input, lookback, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccVwapSlope RccVwapSlope(int lookback, bool mostrarGuia)
		{
			return indicator.RccVwapSlope(Input, lookback, mostrarGuia);
		}

		public Indicators.RccVwapSlope RccVwapSlope(ISeries<double> input, int lookback, bool mostrarGuia)
		{
			return indicator.RccVwapSlope(input, lookback, mostrarGuia);
		}
	}
}
#endregion
