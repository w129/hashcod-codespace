// RCC VWAP con Bandas σ para NinjaTrader 8.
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
	public class RccVwapBands : Indicator
	{
		private double cumPv;
		private double cumVol;
		private double cumPv2;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC VWAP con Bandas σ";
				Description = "VWAP de sesión calculado sin requerir Order Flow+ con bandas de ±1σ y ±2σ. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Band1Mult = 1;
				Band2Mult = 2;
				AddPlot(new Stroke(Brushes.Gold, 2), PlotStyle.Line, "VWAP");
				AddPlot(Brushes.SteelBlue, "Upper1");
				AddPlot(Brushes.SteelBlue, "Lower1");
				AddPlot(Brushes.LightSlateGray, "Upper2");
				AddPlot(Brushes.LightSlateGray, "Lower2");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccVwapBandsGuia", "RCC VWAP con Bandas σ\nCampos: Multiplicador banda 1=1 | Multiplicador banda 2=2\nEsperado: VWAP de sesión calculado sin requerir Order Flow+ con bandas de ±1σ y ±2σ.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (Bars.IsFirstBarOfSession || CurrentBar == 0)
			{
				cumPv = 0;
				cumVol = 0;
				cumPv2 = 0;
			}
			double tp = (High[0] + Low[0] + Close[0]) / 3.0;
			double v = Math.Max(1.0, Volume[0]);
			cumPv += tp * v;
			cumVol += v;
			cumPv2 += tp * tp * v;
			double vwap = cumPv / cumVol;
			double variance = Math.Max(0.0, (cumPv2 / cumVol) - (vwap * vwap));
			double sd = Math.Sqrt(variance);
			Values[0][0] = vwap;
			Values[1][0] = vwap + sd * Band1Mult;
			Values[2][0] = vwap - sd * Band1Mult;
			Values[3][0] = vwap + sd * Band2Mult;
			Values[4][0] = vwap - sd * Band2Mult;
		}

		[NinjaScriptProperty]
		[Range(0.1, double.MaxValue)]
		[Display(Name = "Multiplicador banda 1", Order = 1, GroupName = "Parametros")]
		public double Band1Mult { get; set; }
		[NinjaScriptProperty]
		[Range(0.2, double.MaxValue)]
		[Display(Name = "Multiplicador banda 2", Order = 2, GroupName = "Parametros")]
		public double Band2Mult { get; set; }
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
		private RccVwapBands[] cacheRccVwapBands;
		public RccVwapBands RccVwapBands(double band1Mult, double band2Mult, bool mostrarGuia)
		{
			return RccVwapBands(Input, band1Mult, band2Mult, mostrarGuia);
		}

		public RccVwapBands RccVwapBands(ISeries<double> input, double band1Mult, double band2Mult, bool mostrarGuia)
		{
			if (cacheRccVwapBands != null)
				for (int idx = 0; idx < cacheRccVwapBands.Length; idx++)
					if (cacheRccVwapBands[idx] != null && Math.Abs(cacheRccVwapBands[idx].Band1Mult - band1Mult) < 1e-9 && Math.Abs(cacheRccVwapBands[idx].Band2Mult - band2Mult) < 1e-9 && cacheRccVwapBands[idx].MostrarGuia == mostrarGuia && cacheRccVwapBands[idx].EqualsInput(input))
						return cacheRccVwapBands[idx];
			return CacheIndicator<RccVwapBands>(new RccVwapBands() { Band1Mult = band1Mult, Band2Mult = band2Mult, MostrarGuia = mostrarGuia }, input, ref cacheRccVwapBands);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccVwapBands RccVwapBands(double band1Mult, double band2Mult, bool mostrarGuia)
		{
			return indicator.RccVwapBands(Input, band1Mult, band2Mult, mostrarGuia);
		}

		public Indicators.RccVwapBands RccVwapBands(ISeries<double> input, double band1Mult, double band2Mult, bool mostrarGuia)
		{
			return indicator.RccVwapBands(input, band1Mult, band2Mult, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccVwapBands RccVwapBands(double band1Mult, double band2Mult, bool mostrarGuia)
		{
			return indicator.RccVwapBands(Input, band1Mult, band2Mult, mostrarGuia);
		}

		public Indicators.RccVwapBands RccVwapBands(ISeries<double> input, double band1Mult, double band2Mult, bool mostrarGuia)
		{
			return indicator.RccVwapBands(input, band1Mult, band2Mult, mostrarGuia);
		}
	}
}
#endregion
