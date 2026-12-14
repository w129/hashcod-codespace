// RCC Z-Score del Precio para NinjaTrader 8.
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
	public class RccZScorePrice : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Z-Score del Precio";
				Description = "Desviaciones estándar del cierre respecto a su media de 20 barras (±2σ para reversión). No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				Multiplier = 2;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, "ZScore");
				AddLine(Brushes.Crimson, 2, "+Z");
				AddLine(Brushes.Gray, 0, "0");
				AddLine(Brushes.ForestGreen, -2, "-Z");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccZScorePriceGuia", "RCC Z-Score del Precio\nCampos: Periodo=20 | Multiplicador / Umbral=2\nEsperado: Desviaciones estándar del cierre respecto a su media de 20 barras (±2σ para reversión).", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			double sd = StdDev(Period)[0];
			Values[0][0] = sd > 1e-9 ? (Close[0] - SMA(Period)[0]) / sd : 0.0;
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
		private RccZScorePrice[] cacheRccZScorePrice;
		public RccZScorePrice RccZScorePrice(int period, double multiplier, bool mostrarGuia)
		{
			return RccZScorePrice(Input, period, multiplier, mostrarGuia);
		}

		public RccZScorePrice RccZScorePrice(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccZScorePrice != null)
				for (int idx = 0; idx < cacheRccZScorePrice.Length; idx++)
					if (cacheRccZScorePrice[idx] != null && cacheRccZScorePrice[idx].Period == period && Math.Abs(cacheRccZScorePrice[idx].Multiplier - multiplier) < 1e-9 && cacheRccZScorePrice[idx].MostrarGuia == mostrarGuia && cacheRccZScorePrice[idx].EqualsInput(input))
						return cacheRccZScorePrice[idx];
			return CacheIndicator<RccZScorePrice>(new RccZScorePrice() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccZScorePrice);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccZScorePrice RccZScorePrice(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccZScorePrice(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccZScorePrice RccZScorePrice(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccZScorePrice(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccZScorePrice RccZScorePrice(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccZScorePrice(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccZScorePrice RccZScorePrice(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccZScorePrice(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
