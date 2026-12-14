// RCC Alineación 4 EMAs para NinjaTrader 8.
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
	public class RccTrendAlignment : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Alineación 4 EMAs";
				Description = "Puntúa de -4 a +4 la alineación simultánea de EMA 9, 21, 50 y 200. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 200;
				Multiplier = 1;
				AddPlot(new Stroke(Brushes.ForestGreen, 2), PlotStyle.Bar, "Align4");
				AddLine(Brushes.Gray, 0, "0");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccTrendAlignmentGuia", "RCC Alineación 4 EMAs\nCampos: Periodo=200 | Factor=1\nEsperado: Puntúa de -4 a +4 la alineación simultánea de EMA 9, 21, 50 y 200.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			int sc = 0;
			sc += Close[0] > EMA(9)[0] ? 1 : -1;
			sc += Close[0] > EMA(21)[0] ? 1 : -1;
			sc += Close[0] > EMA(50)[0] ? 1 : -1;
			sc += Close[0] > EMA(Period)[0] ? 1 : -1;
			Values[0][0] = sc;
			PlotBrushes[0][0] = sc >= 2 ? Brushes.ForestGreen : (sc <= -2 ? Brushes.Crimson : Brushes.Gray);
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
		private RccTrendAlignment[] cacheRccTrendAlignment;
		public RccTrendAlignment RccTrendAlignment(int period, double multiplier, bool mostrarGuia)
		{
			return RccTrendAlignment(Input, period, multiplier, mostrarGuia);
		}

		public RccTrendAlignment RccTrendAlignment(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccTrendAlignment != null)
				for (int idx = 0; idx < cacheRccTrendAlignment.Length; idx++)
					if (cacheRccTrendAlignment[idx] != null && cacheRccTrendAlignment[idx].Period == period && Math.Abs(cacheRccTrendAlignment[idx].Multiplier - multiplier) < 1e-9 && cacheRccTrendAlignment[idx].MostrarGuia == mostrarGuia && cacheRccTrendAlignment[idx].EqualsInput(input))
						return cacheRccTrendAlignment[idx];
			return CacheIndicator<RccTrendAlignment>(new RccTrendAlignment() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccTrendAlignment);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccTrendAlignment RccTrendAlignment(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccTrendAlignment(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccTrendAlignment RccTrendAlignment(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccTrendAlignment(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccTrendAlignment RccTrendAlignment(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccTrendAlignment(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccTrendAlignment RccTrendAlignment(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccTrendAlignment(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
