// RCC Barrido de Liquidez para NinjaTrader 8.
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
	public class RccLiquiditySweep : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Barrido de Liquidez";
				Description = "Detecta velas que barren el máximo/mínimo de 20 barras y cierran de regreso dentro del rango. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Lookback = 20;
				AddPlot(new Stroke(Brushes.ForestGreen, 3), PlotStyle.TriangleUp, "SweepLow");
				AddPlot(new Stroke(Brushes.Crimson, 3), PlotStyle.TriangleDown, "SweepHigh");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccLiquiditySweepGuia", "RCC Barrido de Liquidez\nCampos: Ventana liquidez=20\nEsperado: Detecta velas que barren el máximo/mínimo de 20 barras y cierran de regreso dentro del rango.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Lookback + 1) return;
			double prevH = MAX(High, Lookback)[1];
			double prevL = MIN(Low, Lookback)[1];
			if (Low[0] < prevL && Close[0] > prevL) Values[0][0] = Low[0] - TickSize * 4;
			else if (High[0] > prevH && Close[0] < prevH) Values[1][0] = High[0] + TickSize * 4;
		}

		[NinjaScriptProperty]
		[Range(5, int.MaxValue)]
		[Display(Name = "Ventana liquidez", Order = 1, GroupName = "Parametros")]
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
		private RccLiquiditySweep[] cacheRccLiquiditySweep;
		public RccLiquiditySweep RccLiquiditySweep(int lookback, bool mostrarGuia)
		{
			return RccLiquiditySweep(Input, lookback, mostrarGuia);
		}

		public RccLiquiditySweep RccLiquiditySweep(ISeries<double> input, int lookback, bool mostrarGuia)
		{
			if (cacheRccLiquiditySweep != null)
				for (int idx = 0; idx < cacheRccLiquiditySweep.Length; idx++)
					if (cacheRccLiquiditySweep[idx] != null && cacheRccLiquiditySweep[idx].Lookback == lookback && cacheRccLiquiditySweep[idx].MostrarGuia == mostrarGuia && cacheRccLiquiditySweep[idx].EqualsInput(input))
						return cacheRccLiquiditySweep[idx];
			return CacheIndicator<RccLiquiditySweep>(new RccLiquiditySweep() { Lookback = lookback, MostrarGuia = mostrarGuia }, input, ref cacheRccLiquiditySweep);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccLiquiditySweep RccLiquiditySweep(int lookback, bool mostrarGuia)
		{
			return indicator.RccLiquiditySweep(Input, lookback, mostrarGuia);
		}

		public Indicators.RccLiquiditySweep RccLiquiditySweep(ISeries<double> input, int lookback, bool mostrarGuia)
		{
			return indicator.RccLiquiditySweep(input, lookback, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccLiquiditySweep RccLiquiditySweep(int lookback, bool mostrarGuia)
		{
			return indicator.RccLiquiditySweep(Input, lookback, mostrarGuia);
		}

		public Indicators.RccLiquiditySweep RccLiquiditySweep(ISeries<double> input, int lookback, bool mostrarGuia)
		{
			return indicator.RccLiquiditySweep(input, lookback, mostrarGuia);
		}
	}
}
#endregion
