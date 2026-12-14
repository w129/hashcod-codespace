// RCC Máximo/Mínimo Pre-Market para NinjaTrader 8.
// Categoria: Sesiones | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccPreMarketHighLow : Indicator
	{
		private double wH, wL;
		private bool inW, hasW;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Máximo/Mínimo Pre-Market";
				Description = "Traza los extremos construidos antes de las 09:30 como referencias de apertura. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				StartHHMM = 400;
				EndHHMM = 930;
				AddPlot(Brushes.ForestGreen, "WindowHigh");
				AddPlot(Brushes.Crimson, "WindowLow");
			}
		}

		protected override void OnBarUpdate()
		{
			int hhmm = Time[0].Hour * 100 + Time[0].Minute;
			bool inside = StartHHMM < EndHHMM ? (hhmm >= StartHHMM && hhmm < EndHHMM) : (hhmm >= StartHHMM || hhmm < EndHHMM);
			if (inside && !inW) { wH = High[0]; wL = Low[0]; hasW = true; }
			else if (inside) { if (High[0] > wH) wH = High[0]; if (Low[0] < wL) wL = Low[0]; }
			inW = inside;
			if (!hasW) return;
			Values[0][0] = wH;
			Values[1][0] = wL;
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
		private RccPreMarketHighLow[] cacheRccPreMarketHighLow;
		public RccPreMarketHighLow RccPreMarketHighLow(int startHHMM, int endHHMM)
		{
			return RccPreMarketHighLow(Input, startHHMM, endHHMM);
		}

		public RccPreMarketHighLow RccPreMarketHighLow(ISeries<double> input, int startHHMM, int endHHMM)
		{
			if (cacheRccPreMarketHighLow != null)
				for (int idx = 0; idx < cacheRccPreMarketHighLow.Length; idx++)
					if (cacheRccPreMarketHighLow[idx] != null && cacheRccPreMarketHighLow[idx].StartHHMM == startHHMM && cacheRccPreMarketHighLow[idx].EndHHMM == endHHMM && cacheRccPreMarketHighLow[idx].EqualsInput(input))
						return cacheRccPreMarketHighLow[idx];
			return CacheIndicator<RccPreMarketHighLow>(new RccPreMarketHighLow() { StartHHMM = startHHMM, EndHHMM = endHHMM }, input, ref cacheRccPreMarketHighLow);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccPreMarketHighLow RccPreMarketHighLow(int startHHMM, int endHHMM)
		{
			return indicator.RccPreMarketHighLow(Input, startHHMM, endHHMM);
		}

		public Indicators.RccPreMarketHighLow RccPreMarketHighLow(ISeries<double> input, int startHHMM, int endHHMM)
		{
			return indicator.RccPreMarketHighLow(input, startHHMM, endHHMM);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccPreMarketHighLow RccPreMarketHighLow(int startHHMM, int endHHMM)
		{
			return indicator.RccPreMarketHighLow(Input, startHHMM, endHHMM);
		}

		public Indicators.RccPreMarketHighLow RccPreMarketHighLow(ISeries<double> input, int startHHMM, int endHHMM)
		{
			return indicator.RccPreMarketHighLow(input, startHHMM, endHHMM);
		}
	}
}
#endregion
