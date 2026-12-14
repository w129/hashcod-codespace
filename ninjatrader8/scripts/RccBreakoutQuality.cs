// RCC Calidad de Ruptura para NinjaTrader 8.
// Categoria: Multi-Mercado | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccBreakoutQuality : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Calidad de Ruptura";
				Description = "Combina posición del cierre en la barra (CLV) con volumen relativo para puntuar rupturas. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				Multiplier = 1;
				AddPlot(new Stroke(Brushes.ForestGreen, 2), PlotStyle.Bar, "BreakoutScore");
				AddLine(Brushes.Gray, 0, "0");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccBreakoutQualityGuia", "RCC Calidad de Ruptura\nCampos: Periodo=20 | Factor=1\nEsperado: Combina posición del cierre en la barra (CLV) con volumen relativo para puntuar rupturas.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			double rng = Math.Max(TickSize, High[0] - Low[0]);
			double clv = ((Close[0] - Low[0]) - (High[0] - Close[0])) / rng;
			double rvol = Volume[0] / Math.Max(1.0, SMA(Volume, Period)[0]);
			double sc = clv * rvol;
			Values[0][0] = sc;
			PlotBrushes[0][0] = sc >= 0 ? Brushes.ForestGreen : Brushes.Crimson;
		}

		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Periodo", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(0.1, double.MaxValue)]
		[Display(Name = "Factor", Order = 2, GroupName = "Parametros")]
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
		private RccBreakoutQuality[] cacheRccBreakoutQuality;
		public RccBreakoutQuality RccBreakoutQuality(int period, double multiplier, bool mostrarGuia)
		{
			return RccBreakoutQuality(Input, period, multiplier, mostrarGuia);
		}

		public RccBreakoutQuality RccBreakoutQuality(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccBreakoutQuality != null)
				for (int idx = 0; idx < cacheRccBreakoutQuality.Length; idx++)
					if (cacheRccBreakoutQuality[idx] != null && cacheRccBreakoutQuality[idx].Period == period && Math.Abs(cacheRccBreakoutQuality[idx].Multiplier - multiplier) < 1e-9 && cacheRccBreakoutQuality[idx].MostrarGuia == mostrarGuia && cacheRccBreakoutQuality[idx].EqualsInput(input))
						return cacheRccBreakoutQuality[idx];
			return CacheIndicator<RccBreakoutQuality>(new RccBreakoutQuality() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccBreakoutQuality);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccBreakoutQuality RccBreakoutQuality(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccBreakoutQuality(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccBreakoutQuality RccBreakoutQuality(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccBreakoutQuality(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccBreakoutQuality RccBreakoutQuality(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccBreakoutQuality(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccBreakoutQuality RccBreakoutQuality(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccBreakoutQuality(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
