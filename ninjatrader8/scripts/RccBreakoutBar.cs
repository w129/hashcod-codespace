// RCC Barra de Ruptura para NinjaTrader 8.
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
	public class RccBreakoutBar : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Barra de Ruptura";
				Description = "Marca cierres limpios que rompen el máximo o mínimo de las últimas 20 barras. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Lookback = 20;
				AddPlot(new Stroke(Brushes.ForestGreen, 3), PlotStyle.TriangleUp, "BreakUp");
				AddPlot(new Stroke(Brushes.Crimson, 3), PlotStyle.TriangleDown, "BreakDn");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccBreakoutBarGuia", "RCC Barra de Ruptura\nCampos: Barras ruptura=20\nEsperado: Marca cierres limpios que rompen el máximo o mínimo de las últimas 20 barras.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Lookback + 1) return;
			if (Close[0] > MAX(High, Lookback)[1]) Values[0][0] = Low[0] - TickSize * 3;
			else if (Close[0] < MIN(Low, Lookback)[1]) Values[1][0] = High[0] + TickSize * 3;
		}

		[NinjaScriptProperty]
		[Range(3, int.MaxValue)]
		[Display(Name = "Barras ruptura", Order = 1, GroupName = "Parametros")]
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
		private RccBreakoutBar[] cacheRccBreakoutBar;
		public RccBreakoutBar RccBreakoutBar(int lookback, bool mostrarGuia)
		{
			return RccBreakoutBar(Input, lookback, mostrarGuia);
		}

		public RccBreakoutBar RccBreakoutBar(ISeries<double> input, int lookback, bool mostrarGuia)
		{
			if (cacheRccBreakoutBar != null)
				for (int idx = 0; idx < cacheRccBreakoutBar.Length; idx++)
					if (cacheRccBreakoutBar[idx] != null && cacheRccBreakoutBar[idx].Lookback == lookback && cacheRccBreakoutBar[idx].MostrarGuia == mostrarGuia && cacheRccBreakoutBar[idx].EqualsInput(input))
						return cacheRccBreakoutBar[idx];
			return CacheIndicator<RccBreakoutBar>(new RccBreakoutBar() { Lookback = lookback, MostrarGuia = mostrarGuia }, input, ref cacheRccBreakoutBar);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccBreakoutBar RccBreakoutBar(int lookback, bool mostrarGuia)
		{
			return indicator.RccBreakoutBar(Input, lookback, mostrarGuia);
		}

		public Indicators.RccBreakoutBar RccBreakoutBar(ISeries<double> input, int lookback, bool mostrarGuia)
		{
			return indicator.RccBreakoutBar(input, lookback, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccBreakoutBar RccBreakoutBar(int lookback, bool mostrarGuia)
		{
			return indicator.RccBreakoutBar(Input, lookback, mostrarGuia);
		}

		public Indicators.RccBreakoutBar RccBreakoutBar(ISeries<double> input, int lookback, bool mostrarGuia)
		{
			return indicator.RccBreakoutBar(input, lookback, mostrarGuia);
		}
	}
}
#endregion
