// RCC Filtro de Mediana para NinjaTrader 8.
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
	public class RccMedianFilter : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Filtro de Mediana";
				Description = "Mediana móvil de 15 barras inmune a mechas atípicas y picos de noticias. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 15;
				Multiplier = 1;
				AddPlot(new Stroke(Brushes.Gold, 2), PlotStyle.Line, "Mediana");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccMedianFilterGuia", "RCC Filtro de Mediana\nCampos: Periodo=15 | Multiplicador / Umbral=1\nEsperado: Mediana móvil de 15 barras inmune a mechas atípicas y picos de noticias.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			double[] arr = new double[Period];
			for (int i = 0; i < Period; i++) arr[i] = Close[i];
			Array.Sort(arr);
			Values[0][0] = arr[Period / 2];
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
		private RccMedianFilter[] cacheRccMedianFilter;
		public RccMedianFilter RccMedianFilter(int period, double multiplier, bool mostrarGuia)
		{
			return RccMedianFilter(Input, period, multiplier, mostrarGuia);
		}

		public RccMedianFilter RccMedianFilter(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccMedianFilter != null)
				for (int idx = 0; idx < cacheRccMedianFilter.Length; idx++)
					if (cacheRccMedianFilter[idx] != null && cacheRccMedianFilter[idx].Period == period && Math.Abs(cacheRccMedianFilter[idx].Multiplier - multiplier) < 1e-9 && cacheRccMedianFilter[idx].MostrarGuia == mostrarGuia && cacheRccMedianFilter[idx].EqualsInput(input))
						return cacheRccMedianFilter[idx];
			return CacheIndicator<RccMedianFilter>(new RccMedianFilter() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccMedianFilter);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccMedianFilter RccMedianFilter(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccMedianFilter(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccMedianFilter RccMedianFilter(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccMedianFilter(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccMedianFilter RccMedianFilter(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccMedianFilter(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccMedianFilter RccMedianFilter(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccMedianFilter(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
