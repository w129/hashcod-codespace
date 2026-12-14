// RCC MACD Histograma para NinjaTrader 8.
// Categoria: Momento | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccMacdZero : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC MACD Histograma";
				Description = "MACD (12, 26, 9) con línea de señal e histograma coloreado por aceleración. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Fast = 12;
				Slow = 26;
				Smooth = 9;
				AddPlot(Brushes.RoyalBlue, "MACD");
				AddPlot(Brushes.DarkOrange, "Signal");
				AddPlot(new Stroke(Brushes.ForestGreen, 2), PlotStyle.Bar, "Hist");
				AddLine(Brushes.Gray, 0, "Cero");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccMacdZeroGuia", "RCC MACD Histograma\nCampos: Rapida=12 | Lenta=26 | Senal=9\nEsperado: MACD (12, 26, 9) con línea de señal e histograma coloreado por aceleración.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Slow + Smooth) return;
			var m = MACD(Fast, Slow, Smooth);
			Values[0][0] = m.Default[0];
			Values[1][0] = m.Avg[0];
			Values[2][0] = m.Diff[0];
			PlotBrushes[2][0] = m.Diff[0] >= 0 ? Brushes.ForestGreen : Brushes.Crimson;
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Rapida", Order = 1, GroupName = "Parametros")]
		public int Fast { get; set; }
		[NinjaScriptProperty]
		[Range(5, int.MaxValue)]
		[Display(Name = "Lenta", Order = 2, GroupName = "Parametros")]
		public int Slow { get; set; }
		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Senal", Order = 3, GroupName = "Parametros")]
		public int Smooth { get; set; }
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
		private RccMacdZero[] cacheRccMacdZero;
		public RccMacdZero RccMacdZero(int fast, int slow, int smooth, bool mostrarGuia)
		{
			return RccMacdZero(Input, fast, slow, smooth, mostrarGuia);
		}

		public RccMacdZero RccMacdZero(ISeries<double> input, int fast, int slow, int smooth, bool mostrarGuia)
		{
			if (cacheRccMacdZero != null)
				for (int idx = 0; idx < cacheRccMacdZero.Length; idx++)
					if (cacheRccMacdZero[idx] != null && cacheRccMacdZero[idx].Fast == fast && cacheRccMacdZero[idx].Slow == slow && cacheRccMacdZero[idx].Smooth == smooth && cacheRccMacdZero[idx].MostrarGuia == mostrarGuia && cacheRccMacdZero[idx].EqualsInput(input))
						return cacheRccMacdZero[idx];
			return CacheIndicator<RccMacdZero>(new RccMacdZero() { Fast = fast, Slow = slow, Smooth = smooth, MostrarGuia = mostrarGuia }, input, ref cacheRccMacdZero);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccMacdZero RccMacdZero(int fast, int slow, int smooth, bool mostrarGuia)
		{
			return indicator.RccMacdZero(Input, fast, slow, smooth, mostrarGuia);
		}

		public Indicators.RccMacdZero RccMacdZero(ISeries<double> input, int fast, int slow, int smooth, bool mostrarGuia)
		{
			return indicator.RccMacdZero(input, fast, slow, smooth, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccMacdZero RccMacdZero(int fast, int slow, int smooth, bool mostrarGuia)
		{
			return indicator.RccMacdZero(Input, fast, slow, smooth, mostrarGuia);
		}

		public Indicators.RccMacdZero RccMacdZero(ISeries<double> input, int fast, int slow, int smooth, bool mostrarGuia)
		{
			return indicator.RccMacdZero(input, fast, slow, smooth, mostrarGuia);
		}
	}
}
#endregion
