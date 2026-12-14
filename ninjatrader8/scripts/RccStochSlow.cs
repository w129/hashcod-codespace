// RCC Estocástico Lento para NinjaTrader 8.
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
	public class RccStochSlow : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Estocástico Lento";
				Description = "Estocástico suavizado (14, 3, 3) con bandas 80/20 para menor ruido intradía. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				PeriodK = 14;
				PeriodD = 3;
				Smooth = 3;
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
				Draw.TextFixed(this, "RccStochSlowGuia", "RCC Estocástico Lento\nCampos: Periodo K=14 | Periodo D=3 | Suavizado=3\nEsperado: Estocástico suavizado (14, 3, 3) con bandas 80/20 para menor ruido intradía.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < PeriodK + PeriodD + Smooth) return;
			var st = Stochastics(PeriodD, PeriodK, Smooth);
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
		[Range(1, int.MaxValue)]
		[Display(Name = "Suavizado", Order = 3, GroupName = "Parametros")]
		public int Smooth { get; set; }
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
		private RccStochSlow[] cacheRccStochSlow;
		public RccStochSlow RccStochSlow(int periodK, int periodD, int smooth, bool mostrarGuia)
		{
			return RccStochSlow(Input, periodK, periodD, smooth, mostrarGuia);
		}

		public RccStochSlow RccStochSlow(ISeries<double> input, int periodK, int periodD, int smooth, bool mostrarGuia)
		{
			if (cacheRccStochSlow != null)
				for (int idx = 0; idx < cacheRccStochSlow.Length; idx++)
					if (cacheRccStochSlow[idx] != null && cacheRccStochSlow[idx].PeriodK == periodK && cacheRccStochSlow[idx].PeriodD == periodD && cacheRccStochSlow[idx].Smooth == smooth && cacheRccStochSlow[idx].MostrarGuia == mostrarGuia && cacheRccStochSlow[idx].EqualsInput(input))
						return cacheRccStochSlow[idx];
			return CacheIndicator<RccStochSlow>(new RccStochSlow() { PeriodK = periodK, PeriodD = periodD, Smooth = smooth, MostrarGuia = mostrarGuia }, input, ref cacheRccStochSlow);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccStochSlow RccStochSlow(int periodK, int periodD, int smooth, bool mostrarGuia)
		{
			return indicator.RccStochSlow(Input, periodK, periodD, smooth, mostrarGuia);
		}

		public Indicators.RccStochSlow RccStochSlow(ISeries<double> input, int periodK, int periodD, int smooth, bool mostrarGuia)
		{
			return indicator.RccStochSlow(input, periodK, periodD, smooth, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccStochSlow RccStochSlow(int periodK, int periodD, int smooth, bool mostrarGuia)
		{
			return indicator.RccStochSlow(Input, periodK, periodD, smooth, mostrarGuia);
		}

		public Indicators.RccStochSlow RccStochSlow(ISeries<double> input, int periodK, int periodD, int smooth, bool mostrarGuia)
		{
			return indicator.RccStochSlow(input, periodK, periodD, smooth, mostrarGuia);
		}
	}
}
#endregion
