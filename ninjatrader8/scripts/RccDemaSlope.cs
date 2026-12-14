// RCC DEMA Direccional para NinjaTrader 8.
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
	public class RccDemaSlope : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC DEMA Direccional";
				Description = "Doble media exponencial (DEMA 20) coloreada en vivo por dirección de la pendiente. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, "DEMA");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccDemaSlopeGuia", "RCC DEMA Direccional\nCampos: Periodo=20\nEsperado: Doble media exponencial (DEMA 20) coloreada en vivo por dirección de la pendiente.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period + 2) return;
			double cur = DEMA(Period)[0];
			double prev = DEMA(Period)[1];
			Values[0][0] = cur;
			PlotBrushes[0][0] = cur >= prev ? Brushes.ForestGreen : Brushes.Crimson;
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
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
		private RccDemaSlope[] cacheRccDemaSlope;
		public RccDemaSlope RccDemaSlope(int period, bool mostrarGuia)
		{
			return RccDemaSlope(Input, period, mostrarGuia);
		}

		public RccDemaSlope RccDemaSlope(ISeries<double> input, int period, bool mostrarGuia)
		{
			if (cacheRccDemaSlope != null)
				for (int idx = 0; idx < cacheRccDemaSlope.Length; idx++)
					if (cacheRccDemaSlope[idx] != null && cacheRccDemaSlope[idx].Period == period && cacheRccDemaSlope[idx].MostrarGuia == mostrarGuia && cacheRccDemaSlope[idx].EqualsInput(input))
						return cacheRccDemaSlope[idx];
			return CacheIndicator<RccDemaSlope>(new RccDemaSlope() { Period = period, MostrarGuia = mostrarGuia }, input, ref cacheRccDemaSlope);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccDemaSlope RccDemaSlope(int period, bool mostrarGuia)
		{
			return indicator.RccDemaSlope(Input, period, mostrarGuia);
		}

		public Indicators.RccDemaSlope RccDemaSlope(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccDemaSlope(input, period, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccDemaSlope RccDemaSlope(int period, bool mostrarGuia)
		{
			return indicator.RccDemaSlope(Input, period, mostrarGuia);
		}

		public Indicators.RccDemaSlope RccDemaSlope(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccDemaSlope(input, period, mostrarGuia);
		}
	}
}
#endregion
