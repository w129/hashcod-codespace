// RCC Uso del Rango Diario % para NinjaTrader 8.
// Categoria: Estructura | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccDayRangePct : Indicator
	{
		private readonly List<double> dayRanges = new List<double>();
		private double sHigh, sLow;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Uso del Rango Diario %";
				Description = "Mide qué porcentaje del rango promedio diario (ADR 14) ya consumió la sesión. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				AdrDays = 14;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, "ADR%");
				AddLine(Brushes.Crimson, 100, "100% ADR");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccDayRangePctGuia", "RCC Uso del Rango Diario %\nCampos: Dias ADR=14\nEsperado: Mide qué porcentaje del rango promedio diario (ADR 14) ya consumió la sesión.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar == 0) { sHigh = High[0]; sLow = Low[0]; return; }
			if (Bars.IsFirstBarOfSession)
			{
				dayRanges.Add(sHigh - sLow);
				if (dayRanges.Count > AdrDays) dayRanges.RemoveAt(0);
				sHigh = High[0]; sLow = Low[0];
			}
			else { if (High[0] > sHigh) sHigh = High[0]; if (Low[0] < sLow) sLow = Low[0]; }
			if (dayRanges.Count == 0) return;
			double sum = 0.0;
			foreach (double r in dayRanges) sum += r;
			double adr = Math.Max(TickSize, sum / dayRanges.Count);
			Values[0][0] = ((sHigh - sLow) / adr) * 100.0;
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Dias ADR", Order = 1, GroupName = "Parametros")]
		public int AdrDays { get; set; }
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
		private RccDayRangePct[] cacheRccDayRangePct;
		public RccDayRangePct RccDayRangePct(int adrDays, bool mostrarGuia)
		{
			return RccDayRangePct(Input, adrDays, mostrarGuia);
		}

		public RccDayRangePct RccDayRangePct(ISeries<double> input, int adrDays, bool mostrarGuia)
		{
			if (cacheRccDayRangePct != null)
				for (int idx = 0; idx < cacheRccDayRangePct.Length; idx++)
					if (cacheRccDayRangePct[idx] != null && cacheRccDayRangePct[idx].AdrDays == adrDays && cacheRccDayRangePct[idx].MostrarGuia == mostrarGuia && cacheRccDayRangePct[idx].EqualsInput(input))
						return cacheRccDayRangePct[idx];
			return CacheIndicator<RccDayRangePct>(new RccDayRangePct() { AdrDays = adrDays, MostrarGuia = mostrarGuia }, input, ref cacheRccDayRangePct);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccDayRangePct RccDayRangePct(int adrDays, bool mostrarGuia)
		{
			return indicator.RccDayRangePct(Input, adrDays, mostrarGuia);
		}

		public Indicators.RccDayRangePct RccDayRangePct(ISeries<double> input, int adrDays, bool mostrarGuia)
		{
			return indicator.RccDayRangePct(input, adrDays, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccDayRangePct RccDayRangePct(int adrDays, bool mostrarGuia)
		{
			return indicator.RccDayRangePct(Input, adrDays, mostrarGuia);
		}

		public Indicators.RccDayRangePct RccDayRangePct(ISeries<double> input, int adrDays, bool mostrarGuia)
		{
			return indicator.RccDayRangePct(input, adrDays, mostrarGuia);
		}
	}
}
#endregion
