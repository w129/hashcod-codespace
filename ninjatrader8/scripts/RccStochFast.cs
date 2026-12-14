// RCC Estocástico Rápido para NinjaTrader 8.
// Categoria: Momento | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccStochFast : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Estocástico Rápido";
				Description = "Líneas %K y %D rápidas para scalping en retrocesos cortos de tendencia. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				PeriodK = 9;
				PeriodD = 3;
				AddPlot(Brushes.RoyalBlue, "%K");
				AddPlot(Brushes.DarkOrange, "%D");
				AddLine(Brushes.Crimson, 80, "80");
				AddLine(Brushes.ForestGreen, 20, "20");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccStochFastGuia", "RCC Estocástico Rápido\nCampos: Periodo K=9 | Periodo D=3\nEsperado: Líneas %K y %D rápidas para scalping en retrocesos cortos de tendencia.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < PeriodK + PeriodD) return;
			var st = StochasticsFast(PeriodD, PeriodK);
			Values[0][0] = st.K[0];
			Values[1][0] = st.D[0];
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo K", Order = 1, GroupName = "Parametros")]
		public int PeriodK { get; set; }
		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Periodo D", Order = 2, GroupName = "Parametros")]
		public int PeriodD { get; set; }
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
		private RccStochFast[] cacheRccStochFast;
		public RccStochFast RccStochFast(int periodK, int periodD, bool mostrarGuia)
		{
			return RccStochFast(Input, periodK, periodD, mostrarGuia);
		}

		public RccStochFast RccStochFast(ISeries<double> input, int periodK, int periodD, bool mostrarGuia)
		{
			if (cacheRccStochFast != null)
				for (int idx = 0; idx < cacheRccStochFast.Length; idx++)
					if (cacheRccStochFast[idx] != null && cacheRccStochFast[idx].PeriodK == periodK && cacheRccStochFast[idx].PeriodD == periodD && cacheRccStochFast[idx].MostrarGuia == mostrarGuia && cacheRccStochFast[idx].EqualsInput(input))
						return cacheRccStochFast[idx];
			return CacheIndicator<RccStochFast>(new RccStochFast() { PeriodK = periodK, PeriodD = periodD, MostrarGuia = mostrarGuia }, input, ref cacheRccStochFast);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccStochFast RccStochFast(int periodK, int periodD, bool mostrarGuia)
		{
			return indicator.RccStochFast(Input, periodK, periodD, mostrarGuia);
		}

		public Indicators.RccStochFast RccStochFast(ISeries<double> input, int periodK, int periodD, bool mostrarGuia)
		{
			return indicator.RccStochFast(input, periodK, periodD, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccStochFast RccStochFast(int periodK, int periodD, bool mostrarGuia)
		{
			return indicator.RccStochFast(Input, periodK, periodD, mostrarGuia);
		}

		public Indicators.RccStochFast RccStochFast(ISeries<double> input, int periodK, int periodD, bool mostrarGuia)
		{
			return indicator.RccStochFast(input, periodK, periodD, mostrarGuia);
		}
	}
}
#endregion
