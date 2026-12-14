// RCC Momentum Cero para NinjaTrader 8.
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
	public class RccMomentumShift : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Momentum Cero";
				Description = "Diferencia neta de precio frente a N barras con suavizado EMA para cruces limpios. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 14;
				AddPlot(Brushes.Black, "Momentum");
				AddPlot(Brushes.DarkOrange, "Signal");
				AddLine(Brushes.Gray, 0, "Cero");
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar < Period + 5) return;
			Values[0][0] = Momentum(Period)[0];
			Values[1][0] = EMA(Values[0], 5)[0];
		}

		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Periodo", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccMomentumShift[] cacheRccMomentumShift;
		public RccMomentumShift RccMomentumShift(int period)
		{
			return RccMomentumShift(Input, period);
		}

		public RccMomentumShift RccMomentumShift(ISeries<double> input, int period)
		{
			if (cacheRccMomentumShift != null)
				for (int idx = 0; idx < cacheRccMomentumShift.Length; idx++)
					if (cacheRccMomentumShift[idx] != null && cacheRccMomentumShift[idx].Period == period && cacheRccMomentumShift[idx].EqualsInput(input))
						return cacheRccMomentumShift[idx];
			return CacheIndicator<RccMomentumShift>(new RccMomentumShift() { Period = period }, input, ref cacheRccMomentumShift);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccMomentumShift RccMomentumShift(int period)
		{
			return indicator.RccMomentumShift(Input, period);
		}

		public Indicators.RccMomentumShift RccMomentumShift(ISeries<double> input, int period)
		{
			return indicator.RccMomentumShift(input, period);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccMomentumShift RccMomentumShift(int period)
		{
			return indicator.RccMomentumShift(Input, period);
		}

		public Indicators.RccMomentumShift RccMomentumShift(ISeries<double> input, int period)
		{
			return indicator.RccMomentumShift(input, period);
		}
	}
}
#endregion
