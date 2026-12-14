// RCC ATR en Ticks para NinjaTrader 8.
// Categoria: Multi-Mercado | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccAtrTicks : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC ATR en Ticks";
				Description = "Convierte el ATR(14) directamente a ticks enteros del instrumento para colocar stops. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 14;
				Multiplier = 1;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, "ATR Ticks");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccAtrTicksGuia", "RCC ATR en Ticks\nCampos: Periodo=14 | Factor=1\nEsperado: Convierte el ATR(14) directamente a ticks enteros del instrumento para colocar stops.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			Values[0][0] = Math.Round((ATR(Period)[0] / Math.Max(1e-9, TickSize)) * Multiplier);
		}

		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Periodo", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(0.1, double.MaxValue)]
		[Display(Name = "Factor", Order = 2, GroupName = "Parametros")]
		public double Multiplier { get; set; }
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
		private RccAtrTicks[] cacheRccAtrTicks;
		public RccAtrTicks RccAtrTicks(int period, double multiplier, bool mostrarGuia)
		{
			return RccAtrTicks(Input, period, multiplier, mostrarGuia);
		}

		public RccAtrTicks RccAtrTicks(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccAtrTicks != null)
				for (int idx = 0; idx < cacheRccAtrTicks.Length; idx++)
					if (cacheRccAtrTicks[idx] != null && cacheRccAtrTicks[idx].Period == period && Math.Abs(cacheRccAtrTicks[idx].Multiplier - multiplier) < 1e-9 && cacheRccAtrTicks[idx].MostrarGuia == mostrarGuia && cacheRccAtrTicks[idx].EqualsInput(input))
						return cacheRccAtrTicks[idx];
			return CacheIndicator<RccAtrTicks>(new RccAtrTicks() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccAtrTicks);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccAtrTicks RccAtrTicks(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccAtrTicks(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccAtrTicks RccAtrTicks(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccAtrTicks(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccAtrTicks RccAtrTicks(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccAtrTicks(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccAtrTicks RccAtrTicks(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccAtrTicks(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
