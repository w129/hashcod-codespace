// RCC Media VWMA 20 para NinjaTrader 8.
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
	public class RccVolWeightedEma : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Media VWMA 20";
				Description = "Media móvil ponderada por volumen (VWMA) sobre el gráfico para niveles dinámicos. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				AddPlot(new Stroke(Brushes.DeepSkyBlue, 2), PlotStyle.Line, "VWMA");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccVolWeightedEmaGuia", "RCC Media VWMA 20\nCampos: Periodo VWMA=20\nEsperado: Media móvil ponderada por volumen (VWMA) sobre el gráfico para niveles dinámicos.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			double pv = 0.0, vol = 0.0;
			for (int i = 0; i < Period; i++) { double v = Math.Max(1.0, Volume[i]); pv += Close[i] * v; vol += v; }
			Values[0][0] = pv / vol;
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo VWMA", Order = 1, GroupName = "Parametros")]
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
		private RccVolWeightedEma[] cacheRccVolWeightedEma;
		public RccVolWeightedEma RccVolWeightedEma(int period, bool mostrarGuia)
		{
			return RccVolWeightedEma(Input, period, mostrarGuia);
		}

		public RccVolWeightedEma RccVolWeightedEma(ISeries<double> input, int period, bool mostrarGuia)
		{
			if (cacheRccVolWeightedEma != null)
				for (int idx = 0; idx < cacheRccVolWeightedEma.Length; idx++)
					if (cacheRccVolWeightedEma[idx] != null && cacheRccVolWeightedEma[idx].Period == period && cacheRccVolWeightedEma[idx].MostrarGuia == mostrarGuia && cacheRccVolWeightedEma[idx].EqualsInput(input))
						return cacheRccVolWeightedEma[idx];
			return CacheIndicator<RccVolWeightedEma>(new RccVolWeightedEma() { Period = period, MostrarGuia = mostrarGuia }, input, ref cacheRccVolWeightedEma);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccVolWeightedEma RccVolWeightedEma(int period, bool mostrarGuia)
		{
			return indicator.RccVolWeightedEma(Input, period, mostrarGuia);
		}

		public Indicators.RccVolWeightedEma RccVolWeightedEma(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccVolWeightedEma(input, period, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccVolWeightedEma RccVolWeightedEma(int period, bool mostrarGuia)
		{
			return indicator.RccVolWeightedEma(Input, period, mostrarGuia);
		}

		public Indicators.RccVolWeightedEma RccVolWeightedEma(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccVolWeightedEma(input, period, mostrarGuia);
		}
	}
}
#endregion
