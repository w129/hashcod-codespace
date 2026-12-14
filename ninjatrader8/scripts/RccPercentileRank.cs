// RCC Rango Percentil para NinjaTrader 8.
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
	public class RccPercentileRank : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Rango Percentil";
				Description = "Posición porcentual (0–100) del cierre actual dentro de las últimas 50 barras. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 50;
				Multiplier = 1;
				AddPlot(Brushes.RoyalBlue, "Percentil%");
				AddLine(Brushes.Crimson, 90, "90%");
				AddLine(Brushes.ForestGreen, 10, "10%");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccPercentileRankGuia", "RCC Rango Percentil\nCampos: Periodo=50 | Multiplicador / Umbral=1\nEsperado: Posición porcentual (0–100) del cierre actual dentro de las últimas 50 barras.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			int below = 0;
			for (int i = 1; i <= Period; i++) if (Close[i] <= Close[0]) below++;
			Values[0][0] = (below / (double)Period) * 100.0;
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
		private RccPercentileRank[] cacheRccPercentileRank;
		public RccPercentileRank RccPercentileRank(int period, double multiplier, bool mostrarGuia)
		{
			return RccPercentileRank(Input, period, multiplier, mostrarGuia);
		}

		public RccPercentileRank RccPercentileRank(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccPercentileRank != null)
				for (int idx = 0; idx < cacheRccPercentileRank.Length; idx++)
					if (cacheRccPercentileRank[idx] != null && cacheRccPercentileRank[idx].Period == period && Math.Abs(cacheRccPercentileRank[idx].Multiplier - multiplier) < 1e-9 && cacheRccPercentileRank[idx].MostrarGuia == mostrarGuia && cacheRccPercentileRank[idx].EqualsInput(input))
						return cacheRccPercentileRank[idx];
			return CacheIndicator<RccPercentileRank>(new RccPercentileRank() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccPercentileRank);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccPercentileRank RccPercentileRank(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccPercentileRank(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccPercentileRank RccPercentileRank(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccPercentileRank(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccPercentileRank RccPercentileRank(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccPercentileRank(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccPercentileRank RccPercentileRank(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccPercentileRank(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
