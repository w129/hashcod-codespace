// RCC Cuartos de Rango 25/75 para NinjaTrader 8.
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
	public class RccQuarterLevels : Indicator
	{
		private double sHigh, sLow;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Cuartos de Rango 25/75";
				Description = "Divide el rango del día en 25%, 50% y 75% para lectura rápida de zonas operativas. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				AddPlot(Brushes.SteelBlue, "Q75");
				AddPlot(Brushes.Black, "Q50");
				AddPlot(Brushes.SteelBlue, "Q25");
			}
		}

		protected override void OnBarUpdate()
		{
			if (Bars.IsFirstBarOfSession || CurrentBar == 0) { sHigh = High[0]; sLow = Low[0]; }
			else { if (High[0] > sHigh) sHigh = High[0]; if (Low[0] < sLow) sLow = Low[0]; }
			double rng = sHigh - sLow;
			Values[0][0] = sLow + rng * 0.75;
			Values[1][0] = sLow + rng * 0.50;
			Values[2][0] = sLow + rng * 0.25;
		}

	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccQuarterLevels[] cacheRccQuarterLevels;
		public RccQuarterLevels RccQuarterLevels()
		{
			return RccQuarterLevels(Input);
		}

		public RccQuarterLevels RccQuarterLevels(ISeries<double> input)
		{
			if (cacheRccQuarterLevels != null)
				for (int idx = 0; idx < cacheRccQuarterLevels.Length; idx++)
					if (cacheRccQuarterLevels[idx] != null && cacheRccQuarterLevels[idx].EqualsInput(input))
						return cacheRccQuarterLevels[idx];
			return CacheIndicator<RccQuarterLevels>(new RccQuarterLevels(), input, ref cacheRccQuarterLevels);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccQuarterLevels RccQuarterLevels()
		{
			return indicator.RccQuarterLevels(Input);
		}

		public Indicators.RccQuarterLevels RccQuarterLevels(ISeries<double> input)
		{
			return indicator.RccQuarterLevels(input);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccQuarterLevels RccQuarterLevels()
		{
			return indicator.RccQuarterLevels(Input);
		}

		public Indicators.RccQuarterLevels RccQuarterLevels(ISeries<double> input)
		{
			return indicator.RccQuarterLevels(input);
		}
	}
}
#endregion
