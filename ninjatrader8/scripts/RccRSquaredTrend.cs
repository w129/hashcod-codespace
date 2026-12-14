// RCC R² Calidad Tendencia para NinjaTrader 8.
// Categoria: Estadística | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccRSquaredTrend : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC R² Calidad Tendencia";
				Description = "Coeficiente de determinación R² (0 a 1) que mide qué tan lineal y limpia es la tendencia. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				Multiplier = 0.7;
				AddPlot(Brushes.ForestGreen, "R2");
				AddLine(Brushes.Gray, 0.7, "Limpio");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccRSquaredTrendGuia", "RCC R² Calidad Tendencia\nCampos: Periodo=20 | Multiplicador / Umbral=0.7\nEsperado: Coeficiente de determinación R² (0 a 1) que mide qué tan lineal y limpia es la tendencia.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			double sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
			for (int i = 0; i < Period; i++)
			{
				double x = i; double y = Close[Period - 1 - i];
				sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
			}
			double num = Period * sxy - sx * sy;
			double den = Math.Sqrt(Math.Max(0.0, (Period * sxx - sx * sx) * (Period * syy - sy * sy)));
			double r = den > 1e-9 ? num / den : 0.0;
			Values[0][0] = r * r;
		}

		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Periodo", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(0, double.MaxValue)]
		[Display(Name = "Multiplicador / Umbral", Order = 2, GroupName = "Parametros")]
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
		private RccRSquaredTrend[] cacheRccRSquaredTrend;
		public RccRSquaredTrend RccRSquaredTrend(int period, double multiplier, bool mostrarGuia)
		{
			return RccRSquaredTrend(Input, period, multiplier, mostrarGuia);
		}

		public RccRSquaredTrend RccRSquaredTrend(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccRSquaredTrend != null)
				for (int idx = 0; idx < cacheRccRSquaredTrend.Length; idx++)
					if (cacheRccRSquaredTrend[idx] != null && cacheRccRSquaredTrend[idx].Period == period && Math.Abs(cacheRccRSquaredTrend[idx].Multiplier - multiplier) < 1e-9 && cacheRccRSquaredTrend[idx].MostrarGuia == mostrarGuia && cacheRccRSquaredTrend[idx].EqualsInput(input))
						return cacheRccRSquaredTrend[idx];
			return CacheIndicator<RccRSquaredTrend>(new RccRSquaredTrend() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccRSquaredTrend);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccRSquaredTrend RccRSquaredTrend(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccRSquaredTrend(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccRSquaredTrend RccRSquaredTrend(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccRSquaredTrend(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccRSquaredTrend RccRSquaredTrend(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccRSquaredTrend(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccRSquaredTrend RccRSquaredTrend(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccRSquaredTrend(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
