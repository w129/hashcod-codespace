// RCC Proyección 1R / 2R / 3R para NinjaTrader 8.
// Categoria: Riesgo | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccRMultipleLevels : Indicator
	{
		private double anchor;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Proyección 1R / 2R / 3R";
				Description = "Traza objetivos 1R, 2R y 3R sobre el gráfico a partir de la apertura y un stop en puntos. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				StopPoints = 20;
				AddPlot(new Stroke(Brushes.Gold, 2), PlotStyle.Line, "Ancla");
				AddPlot(Brushes.ForestGreen, "+1R");
				AddPlot(Brushes.Teal, "+2R");
				AddPlot(Brushes.RoyalBlue, "+3R");
				AddPlot(Brushes.Crimson, "-1R");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccRMultipleLevelsGuia", "RCC Proyección 1R / 2R / 3R\nCampos: Stop en puntos=20\nEsperado: Traza objetivos 1R, 2R y 3R sobre el gráfico a partir de la apertura y un stop en puntos.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (Bars.IsFirstBarOfSession || CurrentBar == 0) anchor = Open[0];
			Values[0][0] = anchor;
			Values[1][0] = anchor + StopPoints;
			Values[2][0] = anchor + StopPoints * 2.0;
			Values[3][0] = anchor + StopPoints * 3.0;
			Values[4][0] = anchor - StopPoints;
		}

		[NinjaScriptProperty]
		[Range(0.25, double.MaxValue)]
		[Display(Name = "Stop en puntos", Order = 1, GroupName = "Parametros")]
		public double StopPoints { get; set; }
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
		private RccRMultipleLevels[] cacheRccRMultipleLevels;
		public RccRMultipleLevels RccRMultipleLevels(double stopPoints, bool mostrarGuia)
		{
			return RccRMultipleLevels(Input, stopPoints, mostrarGuia);
		}

		public RccRMultipleLevels RccRMultipleLevels(ISeries<double> input, double stopPoints, bool mostrarGuia)
		{
			if (cacheRccRMultipleLevels != null)
				for (int idx = 0; idx < cacheRccRMultipleLevels.Length; idx++)
					if (cacheRccRMultipleLevels[idx] != null && Math.Abs(cacheRccRMultipleLevels[idx].StopPoints - stopPoints) < 1e-9 && cacheRccRMultipleLevels[idx].MostrarGuia == mostrarGuia && cacheRccRMultipleLevels[idx].EqualsInput(input))
						return cacheRccRMultipleLevels[idx];
			return CacheIndicator<RccRMultipleLevels>(new RccRMultipleLevels() { StopPoints = stopPoints, MostrarGuia = mostrarGuia }, input, ref cacheRccRMultipleLevels);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccRMultipleLevels RccRMultipleLevels(double stopPoints, bool mostrarGuia)
		{
			return indicator.RccRMultipleLevels(Input, stopPoints, mostrarGuia);
		}

		public Indicators.RccRMultipleLevels RccRMultipleLevels(ISeries<double> input, double stopPoints, bool mostrarGuia)
		{
			return indicator.RccRMultipleLevels(input, stopPoints, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccRMultipleLevels RccRMultipleLevels(double stopPoints, bool mostrarGuia)
		{
			return indicator.RccRMultipleLevels(Input, stopPoints, mostrarGuia);
		}

		public Indicators.RccRMultipleLevels RccRMultipleLevels(ISeries<double> input, double stopPoints, bool mostrarGuia)
		{
			return indicator.RccRMultipleLevels(input, stopPoints, mostrarGuia);
		}
	}
}
#endregion
