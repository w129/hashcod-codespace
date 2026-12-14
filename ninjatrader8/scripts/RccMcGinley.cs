// RCC McGinley Dynamic para NinjaTrader 8.
// Categoria: Tendencia | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccMcGinley : Indicator
	{
		private Series<double> md;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC McGinley Dynamic";
				Description = "Media dinámica de McGinley que ajusta su velocidad automáticamente a la volatilidad del precio. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 14;
				AddPlot(new Stroke(Brushes.MidnightBlue, 2), PlotStyle.Line, "McGinley");
			}
			else if (State == State.DataLoaded)
			{
				md = new Series<double>(this);
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar == 0) { md[0] = Close[0]; Values[0][0] = Close[0]; return; }
			double prev = md[1] > 1e-9 ? md[1] : Close[0];
			double ratio = Close[0] / prev;
			double denom = Math.Max(1e-6, Period * Math.Pow(ratio, 4.0));
			md[0] = prev + (Close[0] - prev) / denom;
			Values[0][0] = md[0];
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo McGinley", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccMcGinley[] cacheRccMcGinley;
		public RccMcGinley RccMcGinley(int period)
		{
			return RccMcGinley(Input, period);
		}

		public RccMcGinley RccMcGinley(ISeries<double> input, int period)
		{
			if (cacheRccMcGinley != null)
				for (int idx = 0; idx < cacheRccMcGinley.Length; idx++)
					if (cacheRccMcGinley[idx] != null && cacheRccMcGinley[idx].Period == period && cacheRccMcGinley[idx].EqualsInput(input))
						return cacheRccMcGinley[idx];
			return CacheIndicator<RccMcGinley>(new RccMcGinley() { Period = period }, input, ref cacheRccMcGinley);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccMcGinley RccMcGinley(int period)
		{
			return indicator.RccMcGinley(Input, period);
		}

		public Indicators.RccMcGinley RccMcGinley(ISeries<double> input, int period)
		{
			return indicator.RccMcGinley(input, period);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccMcGinley RccMcGinley(int period)
		{
			return indicator.RccMcGinley(Input, period);
		}

		public Indicators.RccMcGinley RccMcGinley(ISeries<double> input, int period)
		{
			return indicator.RccMcGinley(input, period);
		}
	}
}
#endregion
