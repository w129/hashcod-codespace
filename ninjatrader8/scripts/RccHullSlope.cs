// RCC Hull MA Pendiente para NinjaTrader 8.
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
	public class RccHullSlope : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Hull MA Pendiente";
				Description = "Media de Hull (HMA) de bajo retraso con cambio de color según su pendiente barra a barra. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 21;
				AddPlot(new Stroke(Brushes.ForestGreen, 2), PlotStyle.Line, "HMA");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccHullSlopeGuia", "RCC Hull MA Pendiente\nCampos: Periodo HMA=21\nEsperado: Media de Hull (HMA) de bajo retraso con cambio de color según su pendiente barra a barra.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period + 2) return;
			double val = HMA(Period)[0];
			double prev = HMA(Period)[1];
			Values[0][0] = val;
			PlotBrushes[0][0] = val >= prev ? Brushes.ForestGreen : Brushes.Crimson;
		}

		[NinjaScriptProperty]
		[Range(4, int.MaxValue)]
		[Display(Name = "Periodo HMA", Order = 1, GroupName = "Parametros")]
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
		private RccHullSlope[] cacheRccHullSlope;
		public RccHullSlope RccHullSlope(int period, bool mostrarGuia)
		{
			return RccHullSlope(Input, period, mostrarGuia);
		}

		public RccHullSlope RccHullSlope(ISeries<double> input, int period, bool mostrarGuia)
		{
			if (cacheRccHullSlope != null)
				for (int idx = 0; idx < cacheRccHullSlope.Length; idx++)
					if (cacheRccHullSlope[idx] != null && cacheRccHullSlope[idx].Period == period && cacheRccHullSlope[idx].MostrarGuia == mostrarGuia && cacheRccHullSlope[idx].EqualsInput(input))
						return cacheRccHullSlope[idx];
			return CacheIndicator<RccHullSlope>(new RccHullSlope() { Period = period, MostrarGuia = mostrarGuia }, input, ref cacheRccHullSlope);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccHullSlope RccHullSlope(int period, bool mostrarGuia)
		{
			return indicator.RccHullSlope(Input, period, mostrarGuia);
		}

		public Indicators.RccHullSlope RccHullSlope(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccHullSlope(input, period, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccHullSlope RccHullSlope(int period, bool mostrarGuia)
		{
			return indicator.RccHullSlope(Input, period, mostrarGuia);
		}

		public Indicators.RccHullSlope RccHullSlope(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccHullSlope(input, period, mostrarGuia);
		}
	}
}
#endregion
