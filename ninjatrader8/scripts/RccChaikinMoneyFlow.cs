// RCC Chaikin Money Flow para NinjaTrader 8.
// Categoria: Volumen | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccChaikinMoneyFlow : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Chaikin Money Flow";
				Description = "CMF de 20 periodos para medir flujo neto comprador o vendedor ponderado por cierre. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				AddPlot(new Stroke(Brushes.ForestGreen, 2), PlotStyle.Bar, "CMF");
				AddLine(Brushes.Gray, 0, "Cero");
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar < Period) return;
			double c = ChaikinMoneyFlow(Period)[0];
			Values[0][0] = c;
			PlotBrushes[0][0] = c >= 0 ? Brushes.ForestGreen : Brushes.Crimson;
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo CMF", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccChaikinMoneyFlow[] cacheRccChaikinMoneyFlow;
		public RccChaikinMoneyFlow RccChaikinMoneyFlow(int period)
		{
			return RccChaikinMoneyFlow(Input, period);
		}

		public RccChaikinMoneyFlow RccChaikinMoneyFlow(ISeries<double> input, int period)
		{
			if (cacheRccChaikinMoneyFlow != null)
				for (int idx = 0; idx < cacheRccChaikinMoneyFlow.Length; idx++)
					if (cacheRccChaikinMoneyFlow[idx] != null && cacheRccChaikinMoneyFlow[idx].Period == period && cacheRccChaikinMoneyFlow[idx].EqualsInput(input))
						return cacheRccChaikinMoneyFlow[idx];
			return CacheIndicator<RccChaikinMoneyFlow>(new RccChaikinMoneyFlow() { Period = period }, input, ref cacheRccChaikinMoneyFlow);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccChaikinMoneyFlow RccChaikinMoneyFlow(int period)
		{
			return indicator.RccChaikinMoneyFlow(Input, period);
		}

		public Indicators.RccChaikinMoneyFlow RccChaikinMoneyFlow(ISeries<double> input, int period)
		{
			return indicator.RccChaikinMoneyFlow(input, period);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccChaikinMoneyFlow RccChaikinMoneyFlow(int period)
		{
			return indicator.RccChaikinMoneyFlow(Input, period);
		}

		public Indicators.RccChaikinMoneyFlow RccChaikinMoneyFlow(ISeries<double> input, int period)
		{
			return indicator.RccChaikinMoneyFlow(input, period);
		}
	}
}
#endregion
