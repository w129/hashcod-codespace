// RCC Money Flow Index para NinjaTrader 8.
// Categoria: Momento | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccMfiFlow : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Money Flow Index";
				Description = "RSI ponderado por volumen (MFI 14) para validar presión compradora o vendedora. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 14;
				AddPlot(new Stroke(Brushes.DarkCyan, 2), PlotStyle.Line, "MFI");
				AddLine(Brushes.Crimson, 80, "80");
				AddLine(Brushes.ForestGreen, 20, "20");
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar < Period) return;
			Values[0][0] = MFI(Period)[0];
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo MFI", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccMfiFlow[] cacheRccMfiFlow;
		public RccMfiFlow RccMfiFlow(int period)
		{
			return RccMfiFlow(Input, period);
		}

		public RccMfiFlow RccMfiFlow(ISeries<double> input, int period)
		{
			if (cacheRccMfiFlow != null)
				for (int idx = 0; idx < cacheRccMfiFlow.Length; idx++)
					if (cacheRccMfiFlow[idx] != null && cacheRccMfiFlow[idx].Period == period && cacheRccMfiFlow[idx].EqualsInput(input))
						return cacheRccMfiFlow[idx];
			return CacheIndicator<RccMfiFlow>(new RccMfiFlow() { Period = period }, input, ref cacheRccMfiFlow);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccMfiFlow RccMfiFlow(int period)
		{
			return indicator.RccMfiFlow(Input, period);
		}

		public Indicators.RccMfiFlow RccMfiFlow(ISeries<double> input, int period)
		{
			return indicator.RccMfiFlow(input, period);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccMfiFlow RccMfiFlow(int period)
		{
			return indicator.RccMfiFlow(Input, period);
		}

		public Indicators.RccMfiFlow RccMfiFlow(ISeries<double> input, int period)
		{
			return indicator.RccMfiFlow(input, period);
		}
	}
}
#endregion
