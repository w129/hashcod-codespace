// RCC Niveles Semana Previa para NinjaTrader 8.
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
	public class RccWeeklyLevels : Indicator
	{
		private int lastWeek = -1;
		private double wHigh, wLow, prevWHigh, prevWLow;
		private bool hasPrev;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Niveles Semana Previa";
				Description = "Traza máximo, mínimo y punto medio de la semana anterior como imanes de liquidez. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				AddPlot(Brushes.ForestGreen, "PrevWeekHigh");
				AddPlot(Brushes.Gray, "PrevWeekMid");
				AddPlot(Brushes.Crimson, "PrevWeekLow");
			}
		}

		protected override void OnBarUpdate()
		{
			int wk = CultureInfo.InvariantCulture.Calendar.GetWeekOfYear(Time[0], CalendarWeekRule.FirstFourDayWeek, DayOfWeek.Monday);
			if (lastWeek == -1) { lastWeek = wk; wHigh = High[0]; wLow = Low[0]; return; }
			if (wk != lastWeek) { prevWHigh = wHigh; prevWLow = wLow; hasPrev = true; wHigh = High[0]; wLow = Low[0]; lastWeek = wk; }
			else { if (High[0] > wHigh) wHigh = High[0]; if (Low[0] < wLow) wLow = Low[0]; }
			if (!hasPrev) return;
			Values[0][0] = prevWHigh;
			Values[1][0] = (prevWHigh + prevWLow) * 0.5;
			Values[2][0] = prevWLow;
		}

	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccWeeklyLevels[] cacheRccWeeklyLevels;
		public RccWeeklyLevels RccWeeklyLevels()
		{
			return RccWeeklyLevels(Input);
		}

		public RccWeeklyLevels RccWeeklyLevels(ISeries<double> input)
		{
			if (cacheRccWeeklyLevels != null)
				for (int idx = 0; idx < cacheRccWeeklyLevels.Length; idx++)
					if (cacheRccWeeklyLevels[idx] != null && cacheRccWeeklyLevels[idx].EqualsInput(input))
						return cacheRccWeeklyLevels[idx];
			return CacheIndicator<RccWeeklyLevels>(new RccWeeklyLevels(), input, ref cacheRccWeeklyLevels);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccWeeklyLevels RccWeeklyLevels()
		{
			return indicator.RccWeeklyLevels(Input);
		}

		public Indicators.RccWeeklyLevels RccWeeklyLevels(ISeries<double> input)
		{
			return indicator.RccWeeklyLevels(input);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccWeeklyLevels RccWeeklyLevels()
		{
			return indicator.RccWeeklyLevels(Input);
		}

		public Indicators.RccWeeklyLevels RccWeeklyLevels(ISeries<double> input)
		{
			return indicator.RccWeeklyLevels(input);
		}
	}
}
#endregion
