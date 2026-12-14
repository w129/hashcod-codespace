// RCC Detector Outside Bar para NinjaTrader 8.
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
	public class RccOutsideBar : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Detector Outside Bar";
				Description = "Marca velas envolventes de rango completo (High mayor y Low menor que la previa). No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				AddPlot(new Stroke(Brushes.RoyalBlue, 3), PlotStyle.Dot, "OutsideBar");
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar < 1) return;
			if (High[0] > High[1] && Low[0] < Low[1])
			{
				Values[0][0] = Close[0] >= Open[0] ? Low[0] - TickSize * 3 : High[0] + TickSize * 3;
				PlotBrushes[0][0] = Close[0] >= Open[0] ? Brushes.ForestGreen : Brushes.Crimson;
			}
		}

	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccOutsideBar[] cacheRccOutsideBar;
		public RccOutsideBar RccOutsideBar()
		{
			return RccOutsideBar(Input);
		}

		public RccOutsideBar RccOutsideBar(ISeries<double> input)
		{
			if (cacheRccOutsideBar != null)
				for (int idx = 0; idx < cacheRccOutsideBar.Length; idx++)
					if (cacheRccOutsideBar[idx] != null && cacheRccOutsideBar[idx].EqualsInput(input))
						return cacheRccOutsideBar[idx];
			return CacheIndicator<RccOutsideBar>(new RccOutsideBar(), input, ref cacheRccOutsideBar);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccOutsideBar RccOutsideBar()
		{
			return indicator.RccOutsideBar(Input);
		}

		public Indicators.RccOutsideBar RccOutsideBar(ISeries<double> input)
		{
			return indicator.RccOutsideBar(input);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccOutsideBar RccOutsideBar()
		{
			return indicator.RccOutsideBar(Input);
		}

		public Indicators.RccOutsideBar RccOutsideBar(ISeries<double> input)
		{
			return indicator.RccOutsideBar(input);
		}
	}
}
#endregion
