// RCC Apertura Mensual para NinjaTrader 8.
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
	public class RccMonthlyOpen : Indicator
	{
		private int lastMonth = -1;
		private double monthOpen;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Apertura Mensual";
				Description = "Traza la línea de apertura del mes en curso para sesgo macro inmediato. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				AddPlot(new Stroke(Brushes.Black, 2), PlotStyle.Line, "MonthlyOpen");
			}
		}

		protected override void OnBarUpdate()
		{
			if (Time[0].Month != lastMonth) { lastMonth = Time[0].Month; monthOpen = Open[0]; }
			Values[0][0] = monthOpen;
		}

	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccMonthlyOpen[] cacheRccMonthlyOpen;
		public RccMonthlyOpen RccMonthlyOpen()
		{
			return RccMonthlyOpen(Input);
		}

		public RccMonthlyOpen RccMonthlyOpen(ISeries<double> input)
		{
			if (cacheRccMonthlyOpen != null)
				for (int idx = 0; idx < cacheRccMonthlyOpen.Length; idx++)
					if (cacheRccMonthlyOpen[idx] != null && cacheRccMonthlyOpen[idx].EqualsInput(input))
						return cacheRccMonthlyOpen[idx];
			return CacheIndicator<RccMonthlyOpen>(new RccMonthlyOpen(), input, ref cacheRccMonthlyOpen);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccMonthlyOpen RccMonthlyOpen()
		{
			return indicator.RccMonthlyOpen(Input);
		}

		public Indicators.RccMonthlyOpen RccMonthlyOpen(ISeries<double> input)
		{
			return indicator.RccMonthlyOpen(input);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccMonthlyOpen RccMonthlyOpen()
		{
			return indicator.RccMonthlyOpen(Input);
		}

		public Indicators.RccMonthlyOpen RccMonthlyOpen(ISeries<double> input)
		{
			return indicator.RccMonthlyOpen(input);
		}
	}
}
#endregion
