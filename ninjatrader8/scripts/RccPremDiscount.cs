// RCC Zona Premium/Discount para NinjaTrader 8.
// Categoria: Estructura | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccPremDiscount : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Zona Premium/Discount";
				Description = "Oscilador de 0 a 100 indicando si el precio cotiza caro (Premium) o barato (Discount). No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Lookback = 40;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, "PremDisc%");
				AddLine(Brushes.Crimson, 70, "Premium");
				AddLine(Brushes.Gray, 50, "Equilibrio");
				AddLine(Brushes.ForestGreen, 30, "Discount");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccPremDiscountGuia", "RCC Zona Premium/Discount\nCampos: Ventana rango=40\nEsperado: Oscilador de 0 a 100 indicando si el precio cotiza caro (Premium) o barato (Discount).", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Lookback) return;
			double hi = MAX(High, Lookback)[0];
			double lo = MIN(Low, Lookback)[0];
			double rng = Math.Max(TickSize, hi - lo);
			Values[0][0] = ((Close[0] - lo) / rng) * 100.0;
		}

		[NinjaScriptProperty]
		[Range(5, int.MaxValue)]
		[Display(Name = "Ventana rango", Order = 1, GroupName = "Parametros")]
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
		private RccPremDiscount[] cacheRccPremDiscount;
		public RccPremDiscount RccPremDiscount(int lookback, bool mostrarGuia)
		{
			return RccPremDiscount(Input, lookback, mostrarGuia);
		}

		public RccPremDiscount RccPremDiscount(ISeries<double> input, int lookback, bool mostrarGuia)
		{
			if (cacheRccPremDiscount != null)
				for (int idx = 0; idx < cacheRccPremDiscount.Length; idx++)
					if (cacheRccPremDiscount[idx] != null && cacheRccPremDiscount[idx].Lookback == lookback && cacheRccPremDiscount[idx].MostrarGuia == mostrarGuia && cacheRccPremDiscount[idx].EqualsInput(input))
						return cacheRccPremDiscount[idx];
			return CacheIndicator<RccPremDiscount>(new RccPremDiscount() { Lookback = lookback, MostrarGuia = mostrarGuia }, input, ref cacheRccPremDiscount);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccPremDiscount RccPremDiscount(int lookback, bool mostrarGuia)
		{
			return indicator.RccPremDiscount(Input, lookback, mostrarGuia);
		}

		public Indicators.RccPremDiscount RccPremDiscount(ISeries<double> input, int lookback, bool mostrarGuia)
		{
			return indicator.RccPremDiscount(input, lookback, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccPremDiscount RccPremDiscount(int lookback, bool mostrarGuia)
		{
			return indicator.RccPremDiscount(Input, lookback, mostrarGuia);
		}

		public Indicators.RccPremDiscount RccPremDiscount(ISeries<double> input, int lookback, bool mostrarGuia)
		{
			return indicator.RccPremDiscount(input, lookback, mostrarGuia);
		}
	}
}
#endregion
