// RCC Asimetría (Skewness) para NinjaTrader 8.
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
	public class RccSkewnessRolling : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Asimetría (Skewness)";
				Description = "Mide el sesgo asimétrico de los retornos recientes para detectar colas direccionales. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 30;
				Multiplier = 1;
				AddPlot(Brushes.DeepSkyBlue, "Skewness");
				AddLine(Brushes.Gray, 0, "0");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccSkewnessRollingGuia", "RCC Asimetría (Skewness)\nCampos: Periodo=30 | Multiplicador / Umbral=1\nEsperado: Mide el sesgo asimétrico de los retornos recientes para detectar colas direccionales.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period + 1) return;
			double[] rets = new double[Period];
			double mean = 0;
			for (int i = 0; i < Period; i++) { rets[i] = Close[i + 1] > 0 ? (Close[i] - Close[i + 1]) / Close[i + 1] : 0; mean += rets[i]; }
			mean /= Period;
			double var = 0; for (int i = 0; i < Period; i++) var += Math.Pow(rets[i] - mean, 2);
			double sd = Math.Sqrt(var / Period);
			if (sd < 1e-9) { Values[0][0] = 0; return; }
			double m3 = 0; for (int i = 0; i < Period; i++) m3 += Math.Pow((rets[i] - mean) / sd, 3); Values[0][0] = m3 / Period;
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
		private RccSkewnessRolling[] cacheRccSkewnessRolling;
		public RccSkewnessRolling RccSkewnessRolling(int period, double multiplier, bool mostrarGuia)
		{
			return RccSkewnessRolling(Input, period, multiplier, mostrarGuia);
		}

		public RccSkewnessRolling RccSkewnessRolling(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccSkewnessRolling != null)
				for (int idx = 0; idx < cacheRccSkewnessRolling.Length; idx++)
					if (cacheRccSkewnessRolling[idx] != null && cacheRccSkewnessRolling[idx].Period == period && Math.Abs(cacheRccSkewnessRolling[idx].Multiplier - multiplier) < 1e-9 && cacheRccSkewnessRolling[idx].MostrarGuia == mostrarGuia && cacheRccSkewnessRolling[idx].EqualsInput(input))
						return cacheRccSkewnessRolling[idx];
			return CacheIndicator<RccSkewnessRolling>(new RccSkewnessRolling() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccSkewnessRolling);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccSkewnessRolling RccSkewnessRolling(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSkewnessRolling(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccSkewnessRolling RccSkewnessRolling(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSkewnessRolling(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccSkewnessRolling RccSkewnessRolling(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSkewnessRolling(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccSkewnessRolling RccSkewnessRolling(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSkewnessRolling(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
