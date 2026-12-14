// RCC Picos de True Range para NinjaTrader 8.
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
	public class RccTrueRangeSpike : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Picos de True Range";
				Description = "Señala barras cuyo True Range supera 2 veces el ATR promedio. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 14;
				Multiplier = 2;
				AddPlot(new Stroke(Brushes.SteelBlue, 2), PlotStyle.Bar, "TR/ATR");
				AddLine(Brushes.Crimson, 2, "Umbral");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccTrueRangeSpikeGuia", "RCC Picos de True Range\nCampos: Periodo ATR=14 | Umbral=2\nEsperado: Señala barras cuyo True Range supera 2 veces el ATR promedio.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period + 1) return;
			double tr = Math.Max(High[0] - Low[0], Math.Max(Math.Abs(High[0] - Close[1]), Math.Abs(Low[0] - Close[1])));
			double ratio = tr / Math.Max(TickSize, ATR(Period)[0]);
			Values[0][0] = ratio;
			PlotBrushes[0][0] = ratio >= Multiplier ? Brushes.Crimson : Brushes.SteelBlue;
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo ATR", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(1.0, double.MaxValue)]
		[Display(Name = "Umbral", Order = 2, GroupName = "Parametros")]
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
		private RccTrueRangeSpike[] cacheRccTrueRangeSpike;
		public RccTrueRangeSpike RccTrueRangeSpike(int period, double multiplier, bool mostrarGuia)
		{
			return RccTrueRangeSpike(Input, period, multiplier, mostrarGuia);
		}

		public RccTrueRangeSpike RccTrueRangeSpike(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccTrueRangeSpike != null)
				for (int idx = 0; idx < cacheRccTrueRangeSpike.Length; idx++)
					if (cacheRccTrueRangeSpike[idx] != null && cacheRccTrueRangeSpike[idx].Period == period && Math.Abs(cacheRccTrueRangeSpike[idx].Multiplier - multiplier) < 1e-9 && cacheRccTrueRangeSpike[idx].MostrarGuia == mostrarGuia && cacheRccTrueRangeSpike[idx].EqualsInput(input))
						return cacheRccTrueRangeSpike[idx];
			return CacheIndicator<RccTrueRangeSpike>(new RccTrueRangeSpike() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccTrueRangeSpike);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccTrueRangeSpike RccTrueRangeSpike(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccTrueRangeSpike(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccTrueRangeSpike RccTrueRangeSpike(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccTrueRangeSpike(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccTrueRangeSpike RccTrueRangeSpike(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccTrueRangeSpike(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccTrueRangeSpike RccTrueRangeSpike(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccTrueRangeSpike(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
