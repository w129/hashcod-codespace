// RCC Positive Volume Index para NinjaTrader 8.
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
	public class RccPviIndex : Indicator
	{
		private Series<double> pvi;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Positive Volume Index";
				Description = "Rastrea el movimiento en barras donde el volumen aumenta respecto a la barra previa. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				SignalPeriod = 25;
				AddPlot(Brushes.ForestGreen, "PVI");
				AddPlot(Brushes.DarkOrange, "Signal");
			}
			else if (State == State.DataLoaded)
			{
				pvi = new Series<double>(this);
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar < 1 || Math.Abs(Close[1]) < 1e-9) { pvi[0] = 1000.0; return; }
			pvi[0] = Volume[0] > Volume[1] ? pvi[1] * (1.0 + (Close[0] - Close[1]) / Close[1]) : pvi[1];
			Values[0][0] = pvi[0];
			Values[1][0] = EMA(pvi, SignalPeriod)[0];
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
		private RccPviIndex[] cacheRccPviIndex;
		public RccPviIndex RccPviIndex(int signalPeriod)
		{
			return RccPviIndex(Input, signalPeriod);
		}

		public RccPviIndex RccPviIndex(ISeries<double> input, int signalPeriod)
		{
			if (cacheRccPviIndex != null)
				for (int idx = 0; idx < cacheRccPviIndex.Length; idx++)
					if (cacheRccPviIndex[idx] != null && cacheRccPviIndex[idx].SignalPeriod == signalPeriod && cacheRccPviIndex[idx].EqualsInput(input))
						return cacheRccPviIndex[idx];
			return CacheIndicator<RccPviIndex>(new RccPviIndex() { SignalPeriod = signalPeriod }, input, ref cacheRccPviIndex);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccPviIndex RccPviIndex(int signalPeriod)
		{
			return indicator.RccPviIndex(Input, signalPeriod);
		}

		public Indicators.RccPviIndex RccPviIndex(ISeries<double> input, int signalPeriod)
		{
			return indicator.RccPviIndex(input, signalPeriod);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccPviIndex RccPviIndex(int signalPeriod)
		{
			return indicator.RccPviIndex(Input, signalPeriod);
		}

		public Indicators.RccPviIndex RccPviIndex(ISeries<double> input, int signalPeriod)
		{
			return indicator.RccPviIndex(input, signalPeriod);
		}
	}
}
#endregion
