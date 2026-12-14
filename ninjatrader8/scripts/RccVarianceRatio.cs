// RCC Ratio de Varianza para NinjaTrader 8.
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
	public class RccVarianceRatio : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Ratio de Varianza";
				Description = "Compara varianza de retornos de 4 barras contra 4× varianza de 1 barra (test random walk). No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 40;
				Multiplier = 1;
				AddPlot(Brushes.RoyalBlue, "VarRatio");
				AddLine(Brushes.Gray, 1.0, "1.0");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccVarianceRatioGuia", "RCC Ratio de Varianza\nCampos: Periodo=40 | Multiplicador / Umbral=1\nEsperado: Compara varianza de retornos de 4 barras contra 4× varianza de 1 barra (test random walk).", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period + 4) return;
			double v1 = 0, v4 = 0;
			for (int i = 0; i < Period; i++) { double d1 = Close[i] - Close[i + 1]; v1 += d1 * d1; }
			for (int i = 0; i < Period; i++) { double d4 = Close[i] - Close[i + 4]; v4 += d4 * d4; }
			Values[0][0] = v1 > 1e-9 ? (v4 / (4.0 * v1)) : 1.0;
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
		private RccVarianceRatio[] cacheRccVarianceRatio;
		public RccVarianceRatio RccVarianceRatio(int period, double multiplier, bool mostrarGuia)
		{
			return RccVarianceRatio(Input, period, multiplier, mostrarGuia);
		}

		public RccVarianceRatio RccVarianceRatio(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccVarianceRatio != null)
				for (int idx = 0; idx < cacheRccVarianceRatio.Length; idx++)
					if (cacheRccVarianceRatio[idx] != null && cacheRccVarianceRatio[idx].Period == period && Math.Abs(cacheRccVarianceRatio[idx].Multiplier - multiplier) < 1e-9 && cacheRccVarianceRatio[idx].MostrarGuia == mostrarGuia && cacheRccVarianceRatio[idx].EqualsInput(input))
						return cacheRccVarianceRatio[idx];
			return CacheIndicator<RccVarianceRatio>(new RccVarianceRatio() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccVarianceRatio);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccVarianceRatio RccVarianceRatio(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccVarianceRatio(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccVarianceRatio RccVarianceRatio(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccVarianceRatio(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccVarianceRatio RccVarianceRatio(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccVarianceRatio(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccVarianceRatio RccVarianceRatio(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccVarianceRatio(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
