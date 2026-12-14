// RCC Autocorrelación Lag-1 para NinjaTrader 8.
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
	public class RccAutocorrLag1 : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Autocorrelación Lag-1";
				Description = "Correlación de retornos consecutivos: positiva favorece momentum, negativa reversión. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 30;
				Multiplier = 0;
				AddPlot(Brushes.RoyalBlue, "Autocorr");
				AddLine(Brushes.Gray, 0, "0");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccAutocorrLag1Guia", "RCC Autocorrelación Lag-1\nCampos: Periodo=30 | Multiplicador / Umbral=0\nEsperado: Correlación de retornos consecutivos: positiva favorece momentum, negativa reversión.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period + 2) return;
			double mean = 0;
			double[] r = new double[Period + 1];
			for (int i = 0; i <= Period; i++) { r[i] = Close[i] - Close[i + 1]; if (i < Period) mean += r[i]; }
			mean /= Period;
			double num = 0, den = 0;
			for (int i = 0; i < Period; i++) { num += (r[i] - mean) * (r[i + 1] - mean); den += (r[i] - mean) * (r[i] - mean); }
			Values[0][0] = den > 1e-9 ? num / den : 0.0;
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
		private RccAutocorrLag1[] cacheRccAutocorrLag1;
		public RccAutocorrLag1 RccAutocorrLag1(int period, double multiplier, bool mostrarGuia)
		{
			return RccAutocorrLag1(Input, period, multiplier, mostrarGuia);
		}

		public RccAutocorrLag1 RccAutocorrLag1(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccAutocorrLag1 != null)
				for (int idx = 0; idx < cacheRccAutocorrLag1.Length; idx++)
					if (cacheRccAutocorrLag1[idx] != null && cacheRccAutocorrLag1[idx].Period == period && Math.Abs(cacheRccAutocorrLag1[idx].Multiplier - multiplier) < 1e-9 && cacheRccAutocorrLag1[idx].MostrarGuia == mostrarGuia && cacheRccAutocorrLag1[idx].EqualsInput(input))
						return cacheRccAutocorrLag1[idx];
			return CacheIndicator<RccAutocorrLag1>(new RccAutocorrLag1() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccAutocorrLag1);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccAutocorrLag1 RccAutocorrLag1(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccAutocorrLag1(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccAutocorrLag1 RccAutocorrLag1(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccAutocorrLag1(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccAutocorrLag1 RccAutocorrLag1(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccAutocorrLag1(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccAutocorrLag1 RccAutocorrLag1(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccAutocorrLag1(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
