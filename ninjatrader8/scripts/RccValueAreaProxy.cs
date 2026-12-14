// RCC Área de Valor ±0.68σ para NinjaTrader 8.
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
	public class RccValueAreaProxy : Indicator
	{
		private double cumPv, cumVol, cumPv2;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Área de Valor ±0.68σ";
				Description = "Aproxima el Value Area intradía alrededor del VWAP con 68% de distribución de sesión. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 1;
				Multiplier = 0.68;
				AddPlot(new Stroke(Brushes.Gold, 2), PlotStyle.Line, "VWAP");
				AddPlot(Brushes.RoyalBlue, "VAH");
				AddPlot(Brushes.RoyalBlue, "VAL");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccValueAreaProxyGuia", "RCC Área de Valor ±0.68σ\nCampos: Periodo=1 | Factor=0.68\nEsperado: Aproxima el Value Area intradía alrededor del VWAP con 68% de distribución de sesión.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (Bars.IsFirstBarOfSession || CurrentBar == 0) { cumPv = 0; cumVol = 0; cumPv2 = 0; }
			double tp = (High[0] + Low[0] + Close[0]) / 3.0;
			double v = Math.Max(1.0, Volume[0]);
			cumPv += tp * v; cumVol += v; cumPv2 += tp * tp * v;
			double vwap = cumPv / cumVol;
			double sd = Math.Sqrt(Math.Max(0.0, (cumPv2 / cumVol) - vwap * vwap));
			Values[0][0] = vwap;
			Values[1][0] = vwap + sd * Multiplier;
			Values[2][0] = vwap - sd * Multiplier;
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
		private RccValueAreaProxy[] cacheRccValueAreaProxy;
		public RccValueAreaProxy RccValueAreaProxy(int period, double multiplier, bool mostrarGuia)
		{
			return RccValueAreaProxy(Input, period, multiplier, mostrarGuia);
		}

		public RccValueAreaProxy RccValueAreaProxy(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccValueAreaProxy != null)
				for (int idx = 0; idx < cacheRccValueAreaProxy.Length; idx++)
					if (cacheRccValueAreaProxy[idx] != null && cacheRccValueAreaProxy[idx].Period == period && Math.Abs(cacheRccValueAreaProxy[idx].Multiplier - multiplier) < 1e-9 && cacheRccValueAreaProxy[idx].MostrarGuia == mostrarGuia && cacheRccValueAreaProxy[idx].EqualsInput(input))
						return cacheRccValueAreaProxy[idx];
			return CacheIndicator<RccValueAreaProxy>(new RccValueAreaProxy() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccValueAreaProxy);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccValueAreaProxy RccValueAreaProxy(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccValueAreaProxy(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccValueAreaProxy RccValueAreaProxy(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccValueAreaProxy(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccValueAreaProxy RccValueAreaProxy(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccValueAreaProxy(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccValueAreaProxy RccValueAreaProxy(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccValueAreaProxy(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
