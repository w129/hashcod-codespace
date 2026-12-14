// RCC Bandas Mediana ± MAD para NinjaTrader 8.
// Categoria: Estadística | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccMadBands : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Bandas Mediana ± MAD";
				Description = "Bandas robustas construidas con Mediana ± 2.5× Desviación Absoluta Mediana (MAD). No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 21;
				Multiplier = 2.5;
				AddPlot(new Stroke(Brushes.Gold, 2), PlotStyle.Line, "Mediana");
				AddPlot(Brushes.SteelBlue, "UpperMAD");
				AddPlot(Brushes.SteelBlue, "LowerMAD");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccMadBandsGuia", "RCC Bandas Mediana ± MAD\nCampos: Periodo=21 | Multiplicador / Umbral=2.5\nEsperado: Bandas robustas construidas con Mediana ± 2.5× Desviación Absoluta Mediana (MAD).", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			double[] arr = new double[Period];
			for (int i = 0; i < Period; i++) arr[i] = Close[i];
			Array.Sort(arr);
			double med = arr[Period / 2];
			double[] dev = new double[Period];
			for (int i = 0; i < Period; i++) dev[i] = Math.Abs(Close[i] - med);
			Array.Sort(dev);
			double mad = dev[Period / 2];
			Values[0][0] = med;
			Values[1][0] = med + mad * Multiplier;
			Values[2][0] = med - mad * Multiplier;
		}

		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Periodo", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(0, double.MaxValue)]
		[Display(Name = "Multiplicador / Umbral", Order = 2, GroupName = "Parametros")]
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
		private RccMadBands[] cacheRccMadBands;
		public RccMadBands RccMadBands(int period, double multiplier, bool mostrarGuia)
		{
			return RccMadBands(Input, period, multiplier, mostrarGuia);
		}

		public RccMadBands RccMadBands(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccMadBands != null)
				for (int idx = 0; idx < cacheRccMadBands.Length; idx++)
					if (cacheRccMadBands[idx] != null && cacheRccMadBands[idx].Period == period && Math.Abs(cacheRccMadBands[idx].Multiplier - multiplier) < 1e-9 && cacheRccMadBands[idx].MostrarGuia == mostrarGuia && cacheRccMadBands[idx].EqualsInput(input))
						return cacheRccMadBands[idx];
			return CacheIndicator<RccMadBands>(new RccMadBands() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccMadBands);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccMadBands RccMadBands(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccMadBands(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccMadBands RccMadBands(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccMadBands(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccMadBands RccMadBands(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccMadBands(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccMadBands RccMadBands(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccMadBands(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
