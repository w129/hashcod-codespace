// RCC Ratio de Colas para NinjaTrader 8.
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
	public class RccTailRatio : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Ratio de Colas";
				Description = "Compara magnitud de las mayores ganancias frente a las mayores caídas en la ventana. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 40;
				Multiplier = 1;
				AddPlot(Brushes.RoyalBlue, "TailRatio");
				AddLine(Brushes.Gray, 1.0, "1.0");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccTailRatioGuia", "RCC Ratio de Colas\nCampos: Periodo=40 | Multiplicador / Umbral=1\nEsperado: Compara magnitud de las mayores ganancias frente a las mayores caídas en la ventana.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period + 1) return;
			double[] r = new double[Period];
			for (int i = 0; i < Period; i++) r[i] = Close[i] - Close[i + 1];
			Array.Sort(r);
			double lo = Math.Abs(r[Math.Max(0, Period / 20)]);
			double hi = Math.Abs(r[Math.Min(Period - 1, Period - 1 - Period / 20)]);
			Values[0][0] = lo > 1e-9 ? hi / lo : 1.0;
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
		private RccTailRatio[] cacheRccTailRatio;
		public RccTailRatio RccTailRatio(int period, double multiplier, bool mostrarGuia)
		{
			return RccTailRatio(Input, period, multiplier, mostrarGuia);
		}

		public RccTailRatio RccTailRatio(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccTailRatio != null)
				for (int idx = 0; idx < cacheRccTailRatio.Length; idx++)
					if (cacheRccTailRatio[idx] != null && cacheRccTailRatio[idx].Period == period && Math.Abs(cacheRccTailRatio[idx].Multiplier - multiplier) < 1e-9 && cacheRccTailRatio[idx].MostrarGuia == mostrarGuia && cacheRccTailRatio[idx].EqualsInput(input))
						return cacheRccTailRatio[idx];
			return CacheIndicator<RccTailRatio>(new RccTailRatio() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccTailRatio);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccTailRatio RccTailRatio(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccTailRatio(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccTailRatio RccTailRatio(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccTailRatio(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccTailRatio RccTailRatio(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccTailRatio(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccTailRatio RccTailRatio(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccTailRatio(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
