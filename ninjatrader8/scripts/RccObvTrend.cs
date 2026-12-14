// RCC OBV con Señal para NinjaTrader 8.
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
	public class RccObvTrend : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC OBV con Señal";
				Description = "On-Balance Volume acompañado de su EMA de 21 periodos para confirmar tendencia. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				SignalPeriod = 21;
				AddPlot(Brushes.RoyalBlue, "OBV");
				AddPlot(Brushes.DarkOrange, "Signal");
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar < SignalPeriod) return;
			Values[0][0] = OBV()[0];
			Values[1][0] = EMA(OBV(), SignalPeriod)[0];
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
		private RccObvTrend[] cacheRccObvTrend;
		public RccObvTrend RccObvTrend(int signalPeriod)
		{
			return RccObvTrend(Input, signalPeriod);
		}

		public RccObvTrend RccObvTrend(ISeries<double> input, int signalPeriod)
		{
			if (cacheRccObvTrend != null)
				for (int idx = 0; idx < cacheRccObvTrend.Length; idx++)
					if (cacheRccObvTrend[idx] != null && cacheRccObvTrend[idx].SignalPeriod == signalPeriod && cacheRccObvTrend[idx].EqualsInput(input))
						return cacheRccObvTrend[idx];
			return CacheIndicator<RccObvTrend>(new RccObvTrend() { SignalPeriod = signalPeriod }, input, ref cacheRccObvTrend);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccObvTrend RccObvTrend(int signalPeriod)
		{
			return indicator.RccObvTrend(Input, signalPeriod);
		}

		public Indicators.RccObvTrend RccObvTrend(ISeries<double> input, int signalPeriod)
		{
			return indicator.RccObvTrend(input, signalPeriod);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccObvTrend RccObvTrend(int signalPeriod)
		{
			return indicator.RccObvTrend(Input, signalPeriod);
		}

		public Indicators.RccObvTrend RccObvTrend(ISeries<double> input, int signalPeriod)
		{
			return indicator.RccObvTrend(input, signalPeriod);
		}
	}
}
#endregion
