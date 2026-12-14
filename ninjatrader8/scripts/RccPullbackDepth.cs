// RCC Profundidad Pullback % para NinjaTrader 8.
// Categoria: Velas | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccPullbackDepth : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Profundidad Pullback %";
				Description = "Calcula el retroceso porcentual del precio respecto al rango de las últimas 20 barras. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Lookback = 20;
				AddPlot(Brushes.RoyalBlue, "Pullback%");
				AddLine(Brushes.DarkOrange, 50, "50%");
				AddLine(Brushes.Crimson, 61.8, "61.8%");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccPullbackDepthGuia", "RCC Profundidad Pullback %\nCampos: Ventana swing=20\nEsperado: Calcula el retroceso porcentual del precio respecto al rango de las últimas 20 barras.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Lookback) return;
			double hi = MAX(High, Lookback)[0];
			double lo = MIN(Low, Lookback)[0];
			double rng = Math.Max(TickSize, hi - lo);
			Values[0][0] = ((hi - Close[0]) / rng) * 100.0;
		}

		[NinjaScriptProperty]
		[Range(5, int.MaxValue)]
		[Display(Name = "Ventana swing", Order = 1, GroupName = "Parametros")]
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
		private RccPullbackDepth[] cacheRccPullbackDepth;
		public RccPullbackDepth RccPullbackDepth(int lookback, bool mostrarGuia)
		{
			return RccPullbackDepth(Input, lookback, mostrarGuia);
		}

		public RccPullbackDepth RccPullbackDepth(ISeries<double> input, int lookback, bool mostrarGuia)
		{
			if (cacheRccPullbackDepth != null)
				for (int idx = 0; idx < cacheRccPullbackDepth.Length; idx++)
					if (cacheRccPullbackDepth[idx] != null && cacheRccPullbackDepth[idx].Lookback == lookback && cacheRccPullbackDepth[idx].MostrarGuia == mostrarGuia && cacheRccPullbackDepth[idx].EqualsInput(input))
						return cacheRccPullbackDepth[idx];
			return CacheIndicator<RccPullbackDepth>(new RccPullbackDepth() { Lookback = lookback, MostrarGuia = mostrarGuia }, input, ref cacheRccPullbackDepth);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccPullbackDepth RccPullbackDepth(int lookback, bool mostrarGuia)
		{
			return indicator.RccPullbackDepth(Input, lookback, mostrarGuia);
		}

		public Indicators.RccPullbackDepth RccPullbackDepth(ISeries<double> input, int lookback, bool mostrarGuia)
		{
			return indicator.RccPullbackDepth(input, lookback, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccPullbackDepth RccPullbackDepth(int lookback, bool mostrarGuia)
		{
			return indicator.RccPullbackDepth(Input, lookback, mostrarGuia);
		}

		public Indicators.RccPullbackDepth RccPullbackDepth(ISeries<double> input, int lookback, bool mostrarGuia)
		{
			return indicator.RccPullbackDepth(input, lookback, mostrarGuia);
		}
	}
}
#endregion
