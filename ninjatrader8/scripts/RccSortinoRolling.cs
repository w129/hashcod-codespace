// RCC Sortino Móvil para NinjaTrader 8.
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
	public class RccSortinoRolling : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Sortino Móvil";
				Description = "Relación retorno medio frente a volatilidad bajista únicamente. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 30;
				Multiplier = 1;
				AddPlot(Brushes.RoyalBlue, "Sortino");
				AddLine(Brushes.Gray, 0, "0");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccSortinoRollingGuia", "RCC Sortino Móvil\nCampos: Periodo=30 | Multiplicador / Umbral=1\nEsperado: Relación retorno medio frente a volatilidad bajista únicamente.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period + 1) return;
			double[] rets = new double[Period];
			double mean = 0;
			for (int i = 0; i < Period; i++) { rets[i] = Close[i + 1] > 0 ? (Close[i] - Close[i + 1]) / Close[i + 1] : 0; mean += rets[i]; }
			mean /= Period;
			double dvar = 0; for (int i = 0; i < Period; i++) if (rets[i] < 0) dvar += rets[i] * rets[i]; double denom = Math.Sqrt(dvar / Period);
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
		private RccSortinoRolling[] cacheRccSortinoRolling;
		public RccSortinoRolling RccSortinoRolling(int period, double multiplier, bool mostrarGuia)
		{
			return RccSortinoRolling(Input, period, multiplier, mostrarGuia);
		}

		public RccSortinoRolling RccSortinoRolling(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccSortinoRolling != null)
				for (int idx = 0; idx < cacheRccSortinoRolling.Length; idx++)
					if (cacheRccSortinoRolling[idx] != null && cacheRccSortinoRolling[idx].Period == period && Math.Abs(cacheRccSortinoRolling[idx].Multiplier - multiplier) < 1e-9 && cacheRccSortinoRolling[idx].MostrarGuia == mostrarGuia && cacheRccSortinoRolling[idx].EqualsInput(input))
						return cacheRccSortinoRolling[idx];
			return CacheIndicator<RccSortinoRolling>(new RccSortinoRolling() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccSortinoRolling);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccSortinoRolling RccSortinoRolling(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSortinoRolling(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccSortinoRolling RccSortinoRolling(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSortinoRolling(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccSortinoRolling RccSortinoRolling(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSortinoRolling(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccSortinoRolling RccSortinoRolling(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSortinoRolling(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
