// RCC Día previo para NinjaTrader 8.
// Copia este archivo en Documentos\NinjaTrader 8\bin\Custom\Indicators\
// y compila con F5. En el gráfico: Indicators → RCC Día previo.
// Dibuja niveles. No envía órdenes.
#region Using declarations
using System.ComponentModel.DataAnnotations;
using System.Windows.Media;
using NinjaTrader.Data;
using NinjaTrader.NinjaScript;
using NinjaTrader.NinjaScript.DrawingTools;
#endregion

namespace NinjaTrader.NinjaScript.Indicators
{
	public class RccPriorDay : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Día previo";
				Description = "Máximo, mínimo y cierre del día anterior. No envía órdenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = false;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar < 1) return;
			double high = PriorDayOHLC().PriorHigh[0];
			double low = PriorDayOHLC().PriorLow[0];
			double close = PriorDayOHLC().PriorClose[0];
			if (high > 0) Draw.HorizontalLine(this, "RccPdh", high, Brushes.SteelBlue);
			if (low > 0) Draw.HorizontalLine(this, "RccPdl", low, Brushes.IndianRed);
			if (close > 0) Draw.HorizontalLine(this, "RccPdc", close, Brushes.DimGray);
		}
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccPriorDay[] cacheRccPriorDay;
		public RccPriorDay RccPriorDay()
		{
			return RccPriorDay(Input);
		}

		public RccPriorDay RccPriorDay(ISeries<double> input)
		{
			if (cacheRccPriorDay != null)
				for (int idx = 0; idx < cacheRccPriorDay.Length; idx++)
					if (cacheRccPriorDay[idx] != null && cacheRccPriorDay[idx].EqualsInput(input))
						return cacheRccPriorDay[idx];
			return CacheIndicator<RccPriorDay>(new RccPriorDay(), input, ref cacheRccPriorDay);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccPriorDay RccPriorDay()
		{
			return indicator.RccPriorDay(Input);
		}

		public Indicators.RccPriorDay RccPriorDay(ISeries<double> input)
		{
			return indicator.RccPriorDay(input);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccPriorDay RccPriorDay()
		{
			return indicator.RccPriorDay(Input);
		}

		public Indicators.RccPriorDay RccPriorDay(ISeries<double> input)
		{
			return indicator.RccPriorDay(input);
		}
	}
}
#endregion
