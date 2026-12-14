// RCC Rango Sesión Asia para NinjaTrader 8.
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
	public class RccAsianRange : Indicator
	{
		private double rHigh;
		private double rLow;
		private bool inWin;
		private bool hasRange;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Rango Sesión Asia";
				Description = "Captura el máximo y mínimo del rango asiático (18:00–02:00) para barridos en Londres/NY. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				StartHHMM = 1800;
				EndHHMM = 200;
				AddPlot(Brushes.RoyalBlue, "Asia High");
				AddPlot(Brushes.DarkOrange, "Asia Low");
			}
		}

		protected override void OnBarUpdate()
		{
			int hhmm = Time[0].Hour * 100 + Time[0].Minute;
			bool inside = StartHHMM < EndHHMM ? (hhmm >= StartHHMM && hhmm < EndHHMM) : (hhmm >= StartHHMM || hhmm < EndHHMM);
			if (inside && !inWin) { rHigh = High[0]; rLow = Low[0]; hasRange = true; }
			else if (inside) { if (High[0] > rHigh) rHigh = High[0]; if (Low[0] < rLow) rLow = Low[0]; }
			inWin = inside;
			if (!hasRange) return;
			Values[0][0] = rHigh;
			Values[1][0] = rLow;
		}

		[NinjaScriptProperty]
		[Range(0, int.MaxValue)]
		[Display(Name = "Inicio HHMM", Order = 1, GroupName = "Parametros")]
		public int StartHHMM { get; set; }
		[NinjaScriptProperty]
		[Range(0, int.MaxValue)]
		[Display(Name = "Fin HHMM", Order = 2, GroupName = "Parametros")]
		public int EndHHMM { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccAsianRange[] cacheRccAsianRange;
		public RccAsianRange RccAsianRange(int startHHMM, int endHHMM)
		{
			return RccAsianRange(Input, startHHMM, endHHMM);
		}

		public RccAsianRange RccAsianRange(ISeries<double> input, int startHHMM, int endHHMM)
		{
			if (cacheRccAsianRange != null)
				for (int idx = 0; idx < cacheRccAsianRange.Length; idx++)
					if (cacheRccAsianRange[idx] != null && cacheRccAsianRange[idx].StartHHMM == startHHMM && cacheRccAsianRange[idx].EndHHMM == endHHMM && cacheRccAsianRange[idx].EqualsInput(input))
						return cacheRccAsianRange[idx];
			return CacheIndicator<RccAsianRange>(new RccAsianRange() { StartHHMM = startHHMM, EndHHMM = endHHMM }, input, ref cacheRccAsianRange);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccAsianRange RccAsianRange(int startHHMM, int endHHMM)
		{
			return indicator.RccAsianRange(Input, startHHMM, endHHMM);
		}

		public Indicators.RccAsianRange RccAsianRange(ISeries<double> input, int startHHMM, int endHHMM)
		{
			return indicator.RccAsianRange(input, startHHMM, endHHMM);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccAsianRange RccAsianRange(int startHHMM, int endHHMM)
		{
			return indicator.RccAsianRange(Input, startHHMM, endHHMM);
		}

		public Indicators.RccAsianRange RccAsianRange(ISeries<double> input, int startHHMM, int endHHMM)
		{
			return indicator.RccAsianRange(input, startHHMM, endHHMM);
		}
	}
}
#endregion
