// RCC Micro Doble Techo/Suelo para NinjaTrader 8.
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
	public class RccMicroDouble : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Micro Doble Techo/Suelo";
				Description = "Identifica pruebas repetidas a un mismo nivel extremo dentro de la ventana reciente. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Lookback = 12;
				ToleranceTicks = 3;
				AddPlot(new Stroke(Brushes.ForestGreen, 3), PlotStyle.Dot, "DoubleLow");
				AddPlot(new Stroke(Brushes.Crimson, 3), PlotStyle.Dot, "DoubleHigh");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccMicroDoubleGuia", "RCC Micro Doble Techo/Suelo\nCampos: Ventana=12 | Tolerancia ticks=3\nEsperado: Identifica pruebas repetidas a un mismo nivel extremo dentro de la ventana reciente.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Lookback + 2) return;
			double tol = ToleranceTicks * TickSize;
			double hi = MAX(High, Lookback)[2];
			double lo = MIN(Low, Lookback)[2];
			if (Math.Abs(Low[0] - lo) <= tol && Close[0] > Open[0]) Values[0][0] = Low[0] - TickSize * 3;
			else if (Math.Abs(High[0] - hi) <= tol && Close[0] < Open[0]) Values[1][0] = High[0] + TickSize * 3;
		}

		[NinjaScriptProperty]
		[Range(3, int.MaxValue)]
		[Display(Name = "Ventana", Order = 1, GroupName = "Parametros")]
		public int Lookback { get; set; }
		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Tolerancia ticks", Order = 2, GroupName = "Parametros")]
		public int ToleranceTicks { get; set; }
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
		private RccMicroDouble[] cacheRccMicroDouble;
		public RccMicroDouble RccMicroDouble(int lookback, int toleranceTicks, bool mostrarGuia)
		{
			return RccMicroDouble(Input, lookback, toleranceTicks, mostrarGuia);
		}

		public RccMicroDouble RccMicroDouble(ISeries<double> input, int lookback, int toleranceTicks, bool mostrarGuia)
		{
			if (cacheRccMicroDouble != null)
				for (int idx = 0; idx < cacheRccMicroDouble.Length; idx++)
					if (cacheRccMicroDouble[idx] != null && cacheRccMicroDouble[idx].Lookback == lookback && cacheRccMicroDouble[idx].ToleranceTicks == toleranceTicks && cacheRccMicroDouble[idx].MostrarGuia == mostrarGuia && cacheRccMicroDouble[idx].EqualsInput(input))
						return cacheRccMicroDouble[idx];
			return CacheIndicator<RccMicroDouble>(new RccMicroDouble() { Lookback = lookback, ToleranceTicks = toleranceTicks, MostrarGuia = mostrarGuia }, input, ref cacheRccMicroDouble);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccMicroDouble RccMicroDouble(int lookback, int toleranceTicks, bool mostrarGuia)
		{
			return indicator.RccMicroDouble(Input, lookback, toleranceTicks, mostrarGuia);
		}

		public Indicators.RccMicroDouble RccMicroDouble(ISeries<double> input, int lookback, int toleranceTicks, bool mostrarGuia)
		{
			return indicator.RccMicroDouble(input, lookback, toleranceTicks, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccMicroDouble RccMicroDouble(int lookback, int toleranceTicks, bool mostrarGuia)
		{
			return indicator.RccMicroDouble(Input, lookback, toleranceTicks, mostrarGuia);
		}

		public Indicators.RccMicroDouble RccMicroDouble(ISeries<double> input, int lookback, int toleranceTicks, bool mostrarGuia)
		{
			return indicator.RccMicroDouble(input, lookback, toleranceTicks, mostrarGuia);
		}
	}
}
#endregion
