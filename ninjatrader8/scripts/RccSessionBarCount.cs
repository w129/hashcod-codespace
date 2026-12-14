// RCC Contador Barras Sesión para NinjaTrader 8.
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
	public class RccSessionBarCount : Indicator
	{
		private int count;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Contador Barras Sesión";
				Description = "Grafica el número de barra dentro de la sesión actual para sincronizar ciclos. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				AddPlot(Brushes.RoyalBlue, "SessionBar");
			}
		}

		protected override void OnBarUpdate()
		{
			if (Bars.IsFirstBarOfSession || CurrentBar == 0) count = 1;
			else count++;
			Values[0][0] = count;
		}

	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccSessionBarCount[] cacheRccSessionBarCount;
		public RccSessionBarCount RccSessionBarCount()
		{
			return RccSessionBarCount(Input);
		}

		public RccSessionBarCount RccSessionBarCount(ISeries<double> input)
		{
			if (cacheRccSessionBarCount != null)
				for (int idx = 0; idx < cacheRccSessionBarCount.Length; idx++)
					if (cacheRccSessionBarCount[idx] != null && cacheRccSessionBarCount[idx].EqualsInput(input))
						return cacheRccSessionBarCount[idx];
			return CacheIndicator<RccSessionBarCount>(new RccSessionBarCount(), input, ref cacheRccSessionBarCount);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccSessionBarCount RccSessionBarCount()
		{
			return indicator.RccSessionBarCount(Input);
		}

		public Indicators.RccSessionBarCount RccSessionBarCount(ISeries<double> input)
		{
			return indicator.RccSessionBarCount(input);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccSessionBarCount RccSessionBarCount()
		{
			return indicator.RccSessionBarCount(Input);
		}

		public Indicators.RccSessionBarCount RccSessionBarCount(ISeries<double> input)
		{
			return indicator.RccSessionBarCount(input);
		}
	}
}
#endregion
