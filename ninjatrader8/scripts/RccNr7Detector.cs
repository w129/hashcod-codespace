// RCC Detector NR7 para NinjaTrader 8.
// Categoria: Volatilidad | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccNr7Detector : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Detector NR7";
				Description = "Marca en el gráfico la barra con el rango más estrecho de las últimas 7 sesiones/barras. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Lookback = 7;
				AddPlot(new Stroke(Brushes.DarkOrange, 3), PlotStyle.Dot, "NR");
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar < Lookback) return;
			double cur = High[0] - Low[0];
			bool narrowest = true;
			for (int i = 1; i < Lookback; i++) if ((High[i] - Low[i]) <= cur) { narrowest = false; break; }
			if (narrowest) Values[0][0] = High[0] + TickSize * 3;
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Ventana NR", Order = 1, GroupName = "Parametros")]
		public int Lookback { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccNr7Detector[] cacheRccNr7Detector;
		public RccNr7Detector RccNr7Detector(int lookback)
		{
			return RccNr7Detector(Input, lookback);
		}

		public RccNr7Detector RccNr7Detector(ISeries<double> input, int lookback)
		{
			if (cacheRccNr7Detector != null)
				for (int idx = 0; idx < cacheRccNr7Detector.Length; idx++)
					if (cacheRccNr7Detector[idx] != null && cacheRccNr7Detector[idx].Lookback == lookback && cacheRccNr7Detector[idx].EqualsInput(input))
						return cacheRccNr7Detector[idx];
			return CacheIndicator<RccNr7Detector>(new RccNr7Detector() { Lookback = lookback }, input, ref cacheRccNr7Detector);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccNr7Detector RccNr7Detector(int lookback)
		{
			return indicator.RccNr7Detector(Input, lookback);
		}

		public Indicators.RccNr7Detector RccNr7Detector(ISeries<double> input, int lookback)
		{
			return indicator.RccNr7Detector(input, lookback);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccNr7Detector RccNr7Detector(int lookback)
		{
			return indicator.RccNr7Detector(Input, lookback);
		}

		public Indicators.RccNr7Detector RccNr7Detector(ISeries<double> input, int lookback)
		{
			return indicator.RccNr7Detector(input, lookback);
		}
	}
}
#endregion
