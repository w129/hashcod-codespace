// RCC Gap en % de ATR para NinjaTrader 8.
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
	public class RccOvernightGapPct : Indicator
	{
		private double gapPts;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Gap en % de ATR";
				Description = "Expresa el hueco de apertura nocturno como fracción del ATR diario para medir si es cerrable. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 14;
				Multiplier = 1;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, "Gap/ATR");
				AddLine(Brushes.Gray, 0, "0");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccOvernightGapPctGuia", "RCC Gap en % de ATR\nCampos: Periodo=14 | Factor=1\nEsperado: Expresa el hueco de apertura nocturno como fracción del ATR diario para medir si es cerrable.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar > 0 && Bars.IsFirstBarOfSession) gapPts = Open[0] - Close[1];
			if (CurrentBar < Period) return;
			Values[0][0] = gapPts / Math.Max(TickSize, ATR(Period)[0]);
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
		private RccOvernightGapPct[] cacheRccOvernightGapPct;
		public RccOvernightGapPct RccOvernightGapPct(int period, double multiplier, bool mostrarGuia)
		{
			return RccOvernightGapPct(Input, period, multiplier, mostrarGuia);
		}

		public RccOvernightGapPct RccOvernightGapPct(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccOvernightGapPct != null)
				for (int idx = 0; idx < cacheRccOvernightGapPct.Length; idx++)
					if (cacheRccOvernightGapPct[idx] != null && cacheRccOvernightGapPct[idx].Period == period && Math.Abs(cacheRccOvernightGapPct[idx].Multiplier - multiplier) < 1e-9 && cacheRccOvernightGapPct[idx].MostrarGuia == mostrarGuia && cacheRccOvernightGapPct[idx].EqualsInput(input))
						return cacheRccOvernightGapPct[idx];
			return CacheIndicator<RccOvernightGapPct>(new RccOvernightGapPct() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccOvernightGapPct);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccOvernightGapPct RccOvernightGapPct(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccOvernightGapPct(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccOvernightGapPct RccOvernightGapPct(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccOvernightGapPct(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccOvernightGapPct RccOvernightGapPct(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccOvernightGapPct(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccOvernightGapPct RccOvernightGapPct(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccOvernightGapPct(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
