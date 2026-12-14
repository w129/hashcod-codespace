// RCC Volume Price Trend para NinjaTrader 8.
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
	public class RccVptTrend : Indicator
	{
		private Series<double> vpt;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Volume Price Trend";
				Description = "Acumula volumen proporcional al retorno porcentual de cada barra con línea de señal. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				SignalPeriod = 20;
				AddPlot(Brushes.RoyalBlue, "VPT");
				AddPlot(Brushes.DarkOrange, "Signal");
			}
			else if (State == State.DataLoaded)
			{
				vpt = new Series<double>(this);
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar < 1 || Math.Abs(Close[1]) < 1e-9) { vpt[0] = 0; return; }
			vpt[0] = vpt[1] + Volume[0] * ((Close[0] - Close[1]) / Close[1]);
			Values[0][0] = vpt[0];
			Values[1][0] = EMA(vpt, SignalPeriod)[0];
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo senal", Order = 1, GroupName = "Parametros")]
		public int SignalPeriod { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccVptTrend[] cacheRccVptTrend;
		public RccVptTrend RccVptTrend(int signalPeriod)
		{
			return RccVptTrend(Input, signalPeriod);
		}

		public RccVptTrend RccVptTrend(ISeries<double> input, int signalPeriod)
		{
			if (cacheRccVptTrend != null)
				for (int idx = 0; idx < cacheRccVptTrend.Length; idx++)
					if (cacheRccVptTrend[idx] != null && cacheRccVptTrend[idx].SignalPeriod == signalPeriod && cacheRccVptTrend[idx].EqualsInput(input))
						return cacheRccVptTrend[idx];
			return CacheIndicator<RccVptTrend>(new RccVptTrend() { SignalPeriod = signalPeriod }, input, ref cacheRccVptTrend);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccVptTrend RccVptTrend(int signalPeriod)
		{
			return indicator.RccVptTrend(Input, signalPeriod);
		}

		public Indicators.RccVptTrend RccVptTrend(ISeries<double> input, int signalPeriod)
		{
			return indicator.RccVptTrend(input, signalPeriod);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccVptTrend RccVptTrend(int signalPeriod)
		{
			return indicator.RccVptTrend(Input, signalPeriod);
		}

		public Indicators.RccVptTrend RccVptTrend(ISeries<double> input, int signalPeriod)
		{
			return indicator.RccVptTrend(input, signalPeriod);
		}
	}
}
#endregion
