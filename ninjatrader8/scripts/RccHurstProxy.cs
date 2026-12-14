// RCC Exponente Hurst Proxy para NinjaTrader 8.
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
	public class RccHurstProxy : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Exponente Hurst Proxy";
				Description = "Estima persistencia (>0.5 tendencia) vs antipersistencia (<0.5 reversión a la media). No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 32;
				Multiplier = 0.5;
				AddPlot(Brushes.RoyalBlue, "Hurst");
				AddLine(Brushes.Gray, 0.5, "Random 0.5");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccHurstProxyGuia", "RCC Exponente Hurst Proxy\nCampos: Periodo=32 | Multiplicador / Umbral=0.5\nEsperado: Estima persistencia (>0.5 tendencia) vs antipersistencia (<0.5 reversión a la media).", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period + 1) return;
			double mean = 0;
			double[] r = new double[Period];
			for (int i = 0; i < Period; i++) { r[i] = Close[i] - Close[i + 1]; mean += r[i]; }
			mean /= Period;
			double cum = 0, maxC = double.MinValue, minC = double.MaxValue, var = 0;
			for (int i = Period - 1; i >= 0; i--) { double d = r[i] - mean; cum += d; if (cum > maxC) maxC = cum; if (cum < minC) minC = cum; var += d * d; }
			double s = Math.Sqrt(var / Period);
			double rs = s > 1e-9 ? (maxC - minC) / s : 1.0;
			Values[0][0] = rs > 1e-9 ? Math.Log(rs) / Math.Log(Period) : 0.5;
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
		private RccHurstProxy[] cacheRccHurstProxy;
		public RccHurstProxy RccHurstProxy(int period, double multiplier, bool mostrarGuia)
		{
			return RccHurstProxy(Input, period, multiplier, mostrarGuia);
		}

		public RccHurstProxy RccHurstProxy(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccHurstProxy != null)
				for (int idx = 0; idx < cacheRccHurstProxy.Length; idx++)
					if (cacheRccHurstProxy[idx] != null && cacheRccHurstProxy[idx].Period == period && Math.Abs(cacheRccHurstProxy[idx].Multiplier - multiplier) < 1e-9 && cacheRccHurstProxy[idx].MostrarGuia == mostrarGuia && cacheRccHurstProxy[idx].EqualsInput(input))
						return cacheRccHurstProxy[idx];
			return CacheIndicator<RccHurstProxy>(new RccHurstProxy() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccHurstProxy);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccHurstProxy RccHurstProxy(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccHurstProxy(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccHurstProxy RccHurstProxy(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccHurstProxy(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccHurstProxy RccHurstProxy(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccHurstProxy(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccHurstProxy RccHurstProxy(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccHurstProxy(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
