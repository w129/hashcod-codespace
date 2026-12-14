// RCC Apertura Semanal para NinjaTrader 8.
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
	public class RccWeeklyOpen : Indicator
	{
		private int lastWeek = -1;
		private double weekOpen;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Apertura Semanal";
				Description = "Dibuja una línea horizontal en el precio de apertura del primer día de la semana. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, "WeeklyOpen");
			}
		}

		protected override void OnBarUpdate()
		{
			int wk = CultureInfo.InvariantCulture.Calendar.GetWeekOfYear(Time[0], CalendarWeekRule.FirstFourDayWeek, DayOfWeek.Monday);
			if (wk != lastWeek) { lastWeek = wk; weekOpen = Open[0]; }
			Values[0][0] = weekOpen;
		}

	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccWeeklyOpen[] cacheRccWeeklyOpen;
		public RccWeeklyOpen RccWeeklyOpen()
		{
			return RccWeeklyOpen(Input);
		}

		public RccWeeklyOpen RccWeeklyOpen(ISeries<double> input)
		{
			if (cacheRccWeeklyOpen != null)
				for (int idx = 0; idx < cacheRccWeeklyOpen.Length; idx++)
					if (cacheRccWeeklyOpen[idx] != null && cacheRccWeeklyOpen[idx].EqualsInput(input))
						return cacheRccWeeklyOpen[idx];
			return CacheIndicator<RccWeeklyOpen>(new RccWeeklyOpen(), input, ref cacheRccWeeklyOpen);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccWeeklyOpen RccWeeklyOpen()
		{
			return indicator.RccWeeklyOpen(Input);
		}

		public Indicators.RccWeeklyOpen RccWeeklyOpen(ISeries<double> input)
		{
			return indicator.RccWeeklyOpen(input);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccWeeklyOpen RccWeeklyOpen()
		{
			return indicator.RccWeeklyOpen(Input);
		}

		public Indicators.RccWeeklyOpen RccWeeklyOpen(ISeries<double> input)
		{
			return indicator.RccWeeklyOpen(input);
		}
	}
}
#endregion
