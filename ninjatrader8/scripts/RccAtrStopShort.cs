// RCC Trailing Stop ATR Corto para NinjaTrader 8.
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
	public class RccAtrStopShort : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Trailing Stop ATR Corto";
				Description = "Chandelier Exit bajista (Mínimo N + mult*ATR) para proteger posiciones cortas. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 22;
				Multiplier = 3;
				AddPlot(new Stroke(Brushes.Crimson, 2), PlotStyle.Line, "ChandelierShort");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccAtrStopShortGuia", "RCC Trailing Stop ATR Corto\nCampos: Periodo=22 | Multiplicador ATR=3\nEsperado: Chandelier Exit bajista (Mínimo N + mult*ATR) para proteger posiciones cortas.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			Values[0][0] = MIN(Low, Period)[0] + ATR(Period)[0] * Multiplier;
		}

		[NinjaScriptProperty]
		[Range(3, int.MaxValue)]
		[Display(Name = "Periodo", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(0.5, double.MaxValue)]
		[Display(Name = "Multiplicador ATR", Order = 2, GroupName = "Parametros")]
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
		private RccAtrStopShort[] cacheRccAtrStopShort;
		public RccAtrStopShort RccAtrStopShort(int period, double multiplier, bool mostrarGuia)
		{
			return RccAtrStopShort(Input, period, multiplier, mostrarGuia);
		}

		public RccAtrStopShort RccAtrStopShort(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccAtrStopShort != null)
				for (int idx = 0; idx < cacheRccAtrStopShort.Length; idx++)
					if (cacheRccAtrStopShort[idx] != null && cacheRccAtrStopShort[idx].Period == period && Math.Abs(cacheRccAtrStopShort[idx].Multiplier - multiplier) < 1e-9 && cacheRccAtrStopShort[idx].MostrarGuia == mostrarGuia && cacheRccAtrStopShort[idx].EqualsInput(input))
						return cacheRccAtrStopShort[idx];
			return CacheIndicator<RccAtrStopShort>(new RccAtrStopShort() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccAtrStopShort);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccAtrStopShort RccAtrStopShort(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccAtrStopShort(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccAtrStopShort RccAtrStopShort(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccAtrStopShort(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccAtrStopShort RccAtrStopShort(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccAtrStopShort(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccAtrStopShort RccAtrStopShort(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccAtrStopShort(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
