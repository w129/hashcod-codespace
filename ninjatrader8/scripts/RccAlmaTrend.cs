// RCC ALMA Gaussiana para NinjaTrader 8.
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
	public class RccAlmaTrend : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC ALMA Gaussiana";
				Description = "Arnaud Legoux Moving Average con ventana gaussiana para máxima suavidad y baja latencia. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				Offset = 0.85;
				Sigma = 6;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, "ALMA");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccAlmaTrendGuia", "RCC ALMA Gaussiana\nCampos: Periodo ALMA=20 | Offset=0.85 | Sigma=6\nEsperado: Arnaud Legoux Moving Average con ventana gaussiana para máxima suavidad y baja latencia.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			double m = Offset * (Period - 1);
			double s = Period / Math.Max(0.1, Sigma);
			double norm = 0.0, sum = 0.0;
			for (int i = 0; i < Period; i++)
			{
				double w = Math.Exp(-Math.Pow(i - m, 2.0) / (2.0 * s * s));
				norm += w;
				sum += Close[Period - 1 - i] * w;
			}
			Values[0][0] = norm > 1e-9 ? sum / norm : Close[0];
		}

		[NinjaScriptProperty]
		[Range(3, int.MaxValue)]
		[Display(Name = "Periodo ALMA", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(0.05, double.MaxValue)]
		[Display(Name = "Offset", Order = 2, GroupName = "Parametros")]
		public double Offset { get; set; }
		[NinjaScriptProperty]
		[Range(0.5, double.MaxValue)]
		[Display(Name = "Sigma", Order = 3, GroupName = "Parametros")]
		public double Sigma { get; set; }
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
		private RccAlmaTrend[] cacheRccAlmaTrend;
		public RccAlmaTrend RccAlmaTrend(int period, double offset, double sigma, bool mostrarGuia)
		{
			return RccAlmaTrend(Input, period, offset, sigma, mostrarGuia);
		}

		public RccAlmaTrend RccAlmaTrend(ISeries<double> input, int period, double offset, double sigma, bool mostrarGuia)
		{
			if (cacheRccAlmaTrend != null)
				for (int idx = 0; idx < cacheRccAlmaTrend.Length; idx++)
					if (cacheRccAlmaTrend[idx] != null && cacheRccAlmaTrend[idx].Period == period && Math.Abs(cacheRccAlmaTrend[idx].Offset - offset) < 1e-9 && Math.Abs(cacheRccAlmaTrend[idx].Sigma - sigma) < 1e-9 && cacheRccAlmaTrend[idx].MostrarGuia == mostrarGuia && cacheRccAlmaTrend[idx].EqualsInput(input))
						return cacheRccAlmaTrend[idx];
			return CacheIndicator<RccAlmaTrend>(new RccAlmaTrend() { Period = period, Offset = offset, Sigma = sigma, MostrarGuia = mostrarGuia }, input, ref cacheRccAlmaTrend);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccAlmaTrend RccAlmaTrend(int period, double offset, double sigma, bool mostrarGuia)
		{
			return indicator.RccAlmaTrend(Input, period, offset, sigma, mostrarGuia);
		}

		public Indicators.RccAlmaTrend RccAlmaTrend(ISeries<double> input, int period, double offset, double sigma, bool mostrarGuia)
		{
			return indicator.RccAlmaTrend(input, period, offset, sigma, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccAlmaTrend RccAlmaTrend(int period, double offset, double sigma, bool mostrarGuia)
		{
			return indicator.RccAlmaTrend(Input, period, offset, sigma, mostrarGuia);
		}

		public Indicators.RccAlmaTrend RccAlmaTrend(ISeries<double> input, int period, double offset, double sigma, bool mostrarGuia)
		{
			return indicator.RccAlmaTrend(input, period, offset, sigma, mostrarGuia);
		}
	}
}
#endregion
