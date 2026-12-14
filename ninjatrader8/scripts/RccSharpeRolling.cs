// RCC Sharpe Móvil para NinjaTrader 8.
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
	public class RccSharpeRolling : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Sharpe Móvil";
				Description = "Relación retorno medio sobre volatilidad de las últimas 30 barras. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 30;
				Multiplier = 1;
				AddPlot(Brushes.RoyalBlue, "Sharpe");
				AddLine(Brushes.Gray, 0, "0");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccSharpeRollingGuia", "RCC Sharpe Móvil\nCampos: Periodo=30 | Multiplicador / Umbral=1\nEsperado: Relación retorno medio sobre volatilidad de las últimas 30 barras.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period + 1) return;
			double[] rets = new double[Period];
			double mean = 0;
			for (int i = 0; i < Period; i++) { rets[i] = Close[i + 1] > 0 ? (Close[i] - Close[i + 1]) / Close[i + 1] : 0; mean += rets[i]; }
			mean /= Period;
			double var = 0; for (int i = 0; i < Period; i++) var += Math.Pow(rets[i] - mean, 2); double denom = Math.Sqrt(var / Period);
			Values[0][0] = denom > 1e-9 ? mean / denom : 0.0;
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
		private RccSharpeRolling[] cacheRccSharpeRolling;
		public RccSharpeRolling RccSharpeRolling(int period, double multiplier, bool mostrarGuia)
		{
			return RccSharpeRolling(Input, period, multiplier, mostrarGuia);
		}

		public RccSharpeRolling RccSharpeRolling(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccSharpeRolling != null)
				for (int idx = 0; idx < cacheRccSharpeRolling.Length; idx++)
					if (cacheRccSharpeRolling[idx] != null && cacheRccSharpeRolling[idx].Period == period && Math.Abs(cacheRccSharpeRolling[idx].Multiplier - multiplier) < 1e-9 && cacheRccSharpeRolling[idx].MostrarGuia == mostrarGuia && cacheRccSharpeRolling[idx].EqualsInput(input))
						return cacheRccSharpeRolling[idx];
			return CacheIndicator<RccSharpeRolling>(new RccSharpeRolling() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccSharpeRolling);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccSharpeRolling RccSharpeRolling(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSharpeRolling(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccSharpeRolling RccSharpeRolling(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSharpeRolling(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccSharpeRolling RccSharpeRolling(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSharpeRolling(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccSharpeRolling RccSharpeRolling(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSharpeRolling(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
