// RCC ATR Dinámico para NinjaTrader 8.
// Categoria: Volatilidad | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccAtrDynamic : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC ATR Dinámico";
				Description = "Compara ATR rápido (7) contra ATR base (21) para identificar expansión de volatilidad. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				FastPeriod = 7;
				SlowPeriod = 21;
				AddPlot(new Stroke(Brushes.Black, 2), PlotStyle.Line, "ATR Ratio");
				AddLine(Brushes.Gray, 1.0, "Normal");
				AddLine(Brushes.DarkOrange, 1.5, "Expansion");
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar < SlowPeriod + 1) return;
			double baseAtr = Math.Max(TickSize, ATR(SlowPeriod)[0]);
			Values[0][0] = ATR(FastPeriod)[0] / baseAtr;
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "ATR rapido", Order = 1, GroupName = "Parametros")]
		public int FastPeriod { get; set; }
		[NinjaScriptProperty]
		[Range(5, int.MaxValue)]
		[Display(Name = "ATR base", Order = 2, GroupName = "Parametros")]
		public int SlowPeriod { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccAtrDynamic[] cacheRccAtrDynamic;
		public RccAtrDynamic RccAtrDynamic(int fastPeriod, int slowPeriod)
		{
			return RccAtrDynamic(Input, fastPeriod, slowPeriod);
		}

		public RccAtrDynamic RccAtrDynamic(ISeries<double> input, int fastPeriod, int slowPeriod)
		{
			if (cacheRccAtrDynamic != null)
				for (int idx = 0; idx < cacheRccAtrDynamic.Length; idx++)
					if (cacheRccAtrDynamic[idx] != null && cacheRccAtrDynamic[idx].FastPeriod == fastPeriod && cacheRccAtrDynamic[idx].SlowPeriod == slowPeriod && cacheRccAtrDynamic[idx].EqualsInput(input))
						return cacheRccAtrDynamic[idx];
			return CacheIndicator<RccAtrDynamic>(new RccAtrDynamic() { FastPeriod = fastPeriod, SlowPeriod = slowPeriod }, input, ref cacheRccAtrDynamic);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccAtrDynamic RccAtrDynamic(int fastPeriod, int slowPeriod)
		{
			return indicator.RccAtrDynamic(Input, fastPeriod, slowPeriod);
		}

		public Indicators.RccAtrDynamic RccAtrDynamic(ISeries<double> input, int fastPeriod, int slowPeriod)
		{
			return indicator.RccAtrDynamic(input, fastPeriod, slowPeriod);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccAtrDynamic RccAtrDynamic(int fastPeriod, int slowPeriod)
		{
			return indicator.RccAtrDynamic(Input, fastPeriod, slowPeriod);
		}

		public Indicators.RccAtrDynamic RccAtrDynamic(ISeries<double> input, int fastPeriod, int slowPeriod)
		{
			return indicator.RccAtrDynamic(input, fastPeriod, slowPeriod);
		}
	}
}
#endregion
