// RCC Trailing Stop ATR Largo para NinjaTrader 8.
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
	public class RccAtrStopLong : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Trailing Stop ATR Largo";
				Description = "Chandelier Exit alcista (Máximo N - mult*ATR) para proteger posiciones largas. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 22;
				Multiplier = 3;
				AddPlot(new Stroke(Brushes.ForestGreen, 2), PlotStyle.Line, "ChandelierLong");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccAtrStopLongGuia", "RCC Trailing Stop ATR Largo\nCampos: Periodo=22 | Multiplicador ATR=3\nEsperado: Chandelier Exit alcista (Máximo N - mult*ATR) para proteger posiciones largas.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			Values[0][0] = MAX(High, Period)[0] - ATR(Period)[0] * Multiplier;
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
		private RccAtrStopLong[] cacheRccAtrStopLong;
		public RccAtrStopLong RccAtrStopLong(int period, double multiplier, bool mostrarGuia)
		{
			return RccAtrStopLong(Input, period, multiplier, mostrarGuia);
		}

		public RccAtrStopLong RccAtrStopLong(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccAtrStopLong != null)
				for (int idx = 0; idx < cacheRccAtrStopLong.Length; idx++)
					if (cacheRccAtrStopLong[idx] != null && cacheRccAtrStopLong[idx].Period == period && Math.Abs(cacheRccAtrStopLong[idx].Multiplier - multiplier) < 1e-9 && cacheRccAtrStopLong[idx].MostrarGuia == mostrarGuia && cacheRccAtrStopLong[idx].EqualsInput(input))
						return cacheRccAtrStopLong[idx];
			return CacheIndicator<RccAtrStopLong>(new RccAtrStopLong() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccAtrStopLong);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccAtrStopLong RccAtrStopLong(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccAtrStopLong(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccAtrStopLong RccAtrStopLong(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccAtrStopLong(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccAtrStopLong RccAtrStopLong(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccAtrStopLong(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccAtrStopLong RccAtrStopLong(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccAtrStopLong(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
