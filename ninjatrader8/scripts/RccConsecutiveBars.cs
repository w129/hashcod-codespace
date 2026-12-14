// RCC Rachas de Velas para NinjaTrader 8.
// Categoria: Velas | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccConsecutiveBars : Indicator
	{
		private int streak;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Rachas de Velas";
				Description = "Cuenta cuántas velas alcistas (+) o bajistas (-) consecutivas acumula el gráfico. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				AddPlot(new Stroke(Brushes.ForestGreen, 2), PlotStyle.Bar, "Streak");
				AddLine(Brushes.Gray, 0, "Cero");
			}
		}

		protected override void OnBarUpdate()
		{
			if (Close[0] > Open[0]) streak = streak > 0 ? streak + 1 : 1;
			else if (Close[0] < Open[0]) streak = streak < 0 ? streak - 1 : -1;
			else streak = 0;
			Values[0][0] = streak;
			PlotBrushes[0][0] = streak >= 0 ? Brushes.ForestGreen : Brushes.Crimson;
		}

	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccConsecutiveBars[] cacheRccConsecutiveBars;
		public RccConsecutiveBars RccConsecutiveBars()
		{
			return RccConsecutiveBars(Input);
		}

		public RccConsecutiveBars RccConsecutiveBars(ISeries<double> input)
		{
			if (cacheRccConsecutiveBars != null)
				for (int idx = 0; idx < cacheRccConsecutiveBars.Length; idx++)
					if (cacheRccConsecutiveBars[idx] != null && cacheRccConsecutiveBars[idx].EqualsInput(input))
						return cacheRccConsecutiveBars[idx];
			return CacheIndicator<RccConsecutiveBars>(new RccConsecutiveBars(), input, ref cacheRccConsecutiveBars);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccConsecutiveBars RccConsecutiveBars()
		{
			return indicator.RccConsecutiveBars(Input);
		}

		public Indicators.RccConsecutiveBars RccConsecutiveBars(ISeries<double> input)
		{
			return indicator.RccConsecutiveBars(input);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccConsecutiveBars RccConsecutiveBars()
		{
			return indicator.RccConsecutiveBars(Input);
		}

		public Indicators.RccConsecutiveBars RccConsecutiveBars(ISeries<double> input)
		{
			return indicator.RccConsecutiveBars(input);
		}
	}
}
#endregion
