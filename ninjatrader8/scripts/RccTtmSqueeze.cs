// RCC Compresión BB/Keltner para NinjaTrader 8.
// Categoria: Volatilidad | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccTtmSqueeze : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Compresión BB/Keltner";
				Description = "Detecta cuando Bollinger entra dentro de Keltner (squeeze) y grafica el momentum de salida. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				BbMult = 2;
				KcMult = 1.5;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, "Momentum");
				AddPlot(new Stroke(Brushes.Crimson, 3), PlotStyle.Dot, "Squeeze");
				AddLine(Brushes.Gray, 0, "Cero");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccTtmSqueezeGuia", "RCC Compresión BB/Keltner\nCampos: Periodo=20 | BB mult=2 | Keltner mult=1.5\nEsperado: Detecta cuando Bollinger entra dentro de Keltner (squeeze) y grafica el momentum de salida.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			double bbHalf = StdDev(Period)[0] * BbMult;
			double kcHalf = ATR(Period)[0] * KcMult;
			bool squeeze = bbHalf < kcHalf;
			double mid = ((MAX(High, Period)[0] + MIN(Low, Period)[0]) * 0.5 + SMA(Period)[0]) * 0.5;
			double mom = Close[0] - mid;
			Values[0][0] = mom;
			PlotBrushes[0][0] = mom >= 0 ? Brushes.ForestGreen : Brushes.Crimson;
			Values[1][0] = 0;
			PlotBrushes[1][0] = squeeze ? Brushes.Crimson : Brushes.ForestGreen;
		}

		[NinjaScriptProperty]
		[Range(5, int.MaxValue)]
		[Display(Name = "Periodo", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(0.5, double.MaxValue)]
		[Display(Name = "BB mult", Order = 2, GroupName = "Parametros")]
		public double BbMult { get; set; }
		[NinjaScriptProperty]
		[Range(0.5, double.MaxValue)]
		[Display(Name = "Keltner mult", Order = 3, GroupName = "Parametros")]
		public double KcMult { get; set; }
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
		private RccTtmSqueeze[] cacheRccTtmSqueeze;
		public RccTtmSqueeze RccTtmSqueeze(int period, double bbMult, double kcMult, bool mostrarGuia)
		{
			return RccTtmSqueeze(Input, period, bbMult, kcMult, mostrarGuia);
		}

		public RccTtmSqueeze RccTtmSqueeze(ISeries<double> input, int period, double bbMult, double kcMult, bool mostrarGuia)
		{
			if (cacheRccTtmSqueeze != null)
				for (int idx = 0; idx < cacheRccTtmSqueeze.Length; idx++)
					if (cacheRccTtmSqueeze[idx] != null && cacheRccTtmSqueeze[idx].Period == period && Math.Abs(cacheRccTtmSqueeze[idx].BbMult - bbMult) < 1e-9 && Math.Abs(cacheRccTtmSqueeze[idx].KcMult - kcMult) < 1e-9 && cacheRccTtmSqueeze[idx].MostrarGuia == mostrarGuia && cacheRccTtmSqueeze[idx].EqualsInput(input))
						return cacheRccTtmSqueeze[idx];
			return CacheIndicator<RccTtmSqueeze>(new RccTtmSqueeze() { Period = period, BbMult = bbMult, KcMult = kcMult, MostrarGuia = mostrarGuia }, input, ref cacheRccTtmSqueeze);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccTtmSqueeze RccTtmSqueeze(int period, double bbMult, double kcMult, bool mostrarGuia)
		{
			return indicator.RccTtmSqueeze(Input, period, bbMult, kcMult, mostrarGuia);
		}

		public Indicators.RccTtmSqueeze RccTtmSqueeze(ISeries<double> input, int period, double bbMult, double kcMult, bool mostrarGuia)
		{
			return indicator.RccTtmSqueeze(input, period, bbMult, kcMult, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccTtmSqueeze RccTtmSqueeze(int period, double bbMult, double kcMult, bool mostrarGuia)
		{
			return indicator.RccTtmSqueeze(Input, period, bbMult, kcMult, mostrarGuia);
		}

		public Indicators.RccTtmSqueeze RccTtmSqueeze(ISeries<double> input, int period, double bbMult, double kcMult, bool mostrarGuia)
		{
			return indicator.RccTtmSqueeze(input, period, bbMult, kcMult, mostrarGuia);
		}
	}
}
#endregion
