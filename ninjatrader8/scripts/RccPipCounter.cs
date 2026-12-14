// RCC Contador de Pips para NinjaTrader 8.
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
	public class RccPipCounter : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Contador de Pips";
				Description = "Muestra el rango actual y promedio en pips/ticks adaptado al tamaño mínimo de precio. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 14;
				Multiplier = 10;
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccPipCounterGuia", "RCC Contador de Pips\nCampos: Periodo=14 | Factor=10\nEsperado: Muestra el rango actual y promedio en pips/ticks adaptado al tamaño mínimo de precio.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			double pipSize = Math.Max(1e-9, TickSize * Multiplier);
			double curPips = (High[0] - Low[0]) / pipSize;
			double atrPips = ATR(Period)[0] / pipSize;
			string txt = string.Format(CultureInfo.InvariantCulture, "Barra: {0:0.0} pips | ATR({1}): {2:0.0} pips", curPips, Period, atrPips);
			Draw.TextFixed(this, "RccPipCounter", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.Black, Brushes.White, 96);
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
		private RccPipCounter[] cacheRccPipCounter;
		public RccPipCounter RccPipCounter(int period, double multiplier, bool mostrarGuia)
		{
			return RccPipCounter(Input, period, multiplier, mostrarGuia);
		}

		public RccPipCounter RccPipCounter(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccPipCounter != null)
				for (int idx = 0; idx < cacheRccPipCounter.Length; idx++)
					if (cacheRccPipCounter[idx] != null && cacheRccPipCounter[idx].Period == period && Math.Abs(cacheRccPipCounter[idx].Multiplier - multiplier) < 1e-9 && cacheRccPipCounter[idx].MostrarGuia == mostrarGuia && cacheRccPipCounter[idx].EqualsInput(input))
						return cacheRccPipCounter[idx];
			return CacheIndicator<RccPipCounter>(new RccPipCounter() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccPipCounter);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccPipCounter RccPipCounter(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccPipCounter(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccPipCounter RccPipCounter(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccPipCounter(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccPipCounter RccPipCounter(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccPipCounter(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccPipCounter RccPipCounter(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccPipCounter(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
