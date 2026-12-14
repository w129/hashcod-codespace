// RCC Elder Force Index para NinjaTrader 8.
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
	public class RccForceIndex : Indicator
	{
		private Series<double> rawForce;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Elder Force Index";
				Description = "Combina cambio de precio y volumen suavizados por EMA 13 para confirmar impulsos. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 13;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, "ForceIndex");
				AddLine(Brushes.Gray, 0, "Cero");
			}
			else if (State == State.DataLoaded)
			{
				rawForce = new Series<double>(this);
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar < 1) { rawForce[0] = 0; return; }
			rawForce[0] = (Close[0] - Close[1]) * Volume[0];
			if (CurrentBar < Period + 1) return;
			Values[0][0] = EMA(rawForce, Period)[0];
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo EMA", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccForceIndex[] cacheRccForceIndex;
		public RccForceIndex RccForceIndex(int period)
		{
			return RccForceIndex(Input, period);
		}

		public RccForceIndex RccForceIndex(ISeries<double> input, int period)
		{
			if (cacheRccForceIndex != null)
				for (int idx = 0; idx < cacheRccForceIndex.Length; idx++)
					if (cacheRccForceIndex[idx] != null && cacheRccForceIndex[idx].Period == period && cacheRccForceIndex[idx].EqualsInput(input))
						return cacheRccForceIndex[idx];
			return CacheIndicator<RccForceIndex>(new RccForceIndex() { Period = period }, input, ref cacheRccForceIndex);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccForceIndex RccForceIndex(int period)
		{
			return indicator.RccForceIndex(Input, period);
		}

		public Indicators.RccForceIndex RccForceIndex(ISeries<double> input, int period)
		{
			return indicator.RccForceIndex(input, period);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccForceIndex RccForceIndex(int period)
		{
			return indicator.RccForceIndex(Input, period);
		}

		public Indicators.RccForceIndex RccForceIndex(ISeries<double> input, int period)
		{
			return indicator.RccForceIndex(input, period);
		}
	}
}
#endregion
