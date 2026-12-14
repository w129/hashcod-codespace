// RCC Detector NR4 para NinjaTrader 8.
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
	public class RccNr4Detector : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Detector NR4";
				Description = "Marca la barra con el rango más estrecho de las últimas 4 barras para gatillos rápidos. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Lookback = 4;
				AddPlot(new Stroke(Brushes.DarkOrange, 3), PlotStyle.Dot, "NR");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccNr4DetectorGuia", "RCC Detector NR4\nCampos: Ventana NR=4\nEsperado: Marca la barra con el rango más estrecho de las últimas 4 barras para gatillos rápidos.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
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
		[NinjaScriptProperty]
		[Display(Name = "Mostrar guia en grafico", Order = 99, GroupName = "Visual")]
		public bool MostrarGuia { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccNr4Detector[] cacheRccNr4Detector;
		public RccNr4Detector RccNr4Detector(int lookback, bool mostrarGuia)
		{
			return RccNr4Detector(Input, lookback, mostrarGuia);
		}

		public RccNr4Detector RccNr4Detector(ISeries<double> input, int lookback, bool mostrarGuia)
		{
			if (cacheRccNr4Detector != null)
				for (int idx = 0; idx < cacheRccNr4Detector.Length; idx++)
					if (cacheRccNr4Detector[idx] != null && cacheRccNr4Detector[idx].Lookback == lookback && cacheRccNr4Detector[idx].MostrarGuia == mostrarGuia && cacheRccNr4Detector[idx].EqualsInput(input))
						return cacheRccNr4Detector[idx];
			return CacheIndicator<RccNr4Detector>(new RccNr4Detector() { Lookback = lookback, MostrarGuia = mostrarGuia }, input, ref cacheRccNr4Detector);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccNr4Detector RccNr4Detector(int lookback, bool mostrarGuia)
		{
			return indicator.RccNr4Detector(Input, lookback, mostrarGuia);
		}

		public Indicators.RccNr4Detector RccNr4Detector(ISeries<double> input, int lookback, bool mostrarGuia)
		{
			return indicator.RccNr4Detector(input, lookback, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccNr4Detector RccNr4Detector(int lookback, bool mostrarGuia)
		{
			return indicator.RccNr4Detector(Input, lookback, mostrarGuia);
		}

		public Indicators.RccNr4Detector RccNr4Detector(ISeries<double> input, int lookback, bool mostrarGuia)
		{
			return indicator.RccNr4Detector(input, lookback, mostrarGuia);
		}
	}
}
#endregion
