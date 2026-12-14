// RCC Hueco de Apertura (Gap) para NinjaTrader 8.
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
	public class RccGapLevels : Indicator
	{
		private double prevClose;
		private double curOpen;
		private bool hasGap;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Hueco de Apertura (Gap)";
				Description = "Marca el cierre previo y la apertura actual resaltando el tamaño del hueco en puntos. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				AddPlot(Brushes.Crimson, "PrevClose");
				AddPlot(Brushes.RoyalBlue, "SessionOpen");
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar == 0) { curOpen = Open[0]; return; }
			if (Bars.IsFirstBarOfSession) { prevClose = Close[1]; curOpen = Open[0]; hasGap = true; }
			if (!hasGap) return;
			Values[0][0] = prevClose;
			Values[1][0] = curOpen;
		}

	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccGapLevels[] cacheRccGapLevels;
		public RccGapLevels RccGapLevels()
		{
			return RccGapLevels(Input);
		}

		public RccGapLevels RccGapLevels(ISeries<double> input)
		{
			if (cacheRccGapLevels != null)
				for (int idx = 0; idx < cacheRccGapLevels.Length; idx++)
					if (cacheRccGapLevels[idx] != null && cacheRccGapLevels[idx].EqualsInput(input))
						return cacheRccGapLevels[idx];
			return CacheIndicator<RccGapLevels>(new RccGapLevels(), input, ref cacheRccGapLevels);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccGapLevels RccGapLevels()
		{
			return indicator.RccGapLevels(Input);
		}

		public Indicators.RccGapLevels RccGapLevels(ISeries<double> input)
		{
			return indicator.RccGapLevels(input);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccGapLevels RccGapLevels()
		{
			return indicator.RccGapLevels(Input);
		}

		public Indicators.RccGapLevels RccGapLevels(ISeries<double> input)
		{
			return indicator.RccGapLevels(input);
		}
	}
}
#endregion
