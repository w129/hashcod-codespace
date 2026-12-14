// RCC Choppiness Index para NinjaTrader 8.
// Categoria: Multi-Mercado | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccChopIndex : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Choppiness Index";
				Description = "Índice de 0 a 100: sobre 61.8 marca consolidación lateral, bajo 38.2 marca tendencia fuerte. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 14;
				Multiplier = 1;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, "CHOP");
				AddLine(Brushes.Crimson, 61.8, "Lateral");
				AddLine(Brushes.ForestGreen, 38.2, "Tendencia");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccChopIndexGuia", "RCC Choppiness Index\nCampos: Periodo=14 | Factor=1\nEsperado: Índice de 0 a 100: sobre 61.8 marca consolidación lateral, bajo 38.2 marca tendencia fuerte.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period + 1) return;
			double atrSum = 0;
			for (int i = 0; i < Period; i++) atrSum += ATR(1)[i];
			double hl = Math.Max(TickSize, MAX(High, Period)[0] - MIN(Low, Period)[0]);
			Values[0][0] = 100.0 * Math.Log10(Math.Max(1e-9, atrSum / hl)) / Math.Log10(Math.Max(2, Period));
		}

		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Periodo", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(0.1, double.MaxValue)]
		[Display(Name = "Factor", Order = 2, GroupName = "Parametros")]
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
		private RccChopIndex[] cacheRccChopIndex;
		public RccChopIndex RccChopIndex(int period, double multiplier, bool mostrarGuia)
		{
			return RccChopIndex(Input, period, multiplier, mostrarGuia);
		}

		public RccChopIndex RccChopIndex(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccChopIndex != null)
				for (int idx = 0; idx < cacheRccChopIndex.Length; idx++)
					if (cacheRccChopIndex[idx] != null && cacheRccChopIndex[idx].Period == period && Math.Abs(cacheRccChopIndex[idx].Multiplier - multiplier) < 1e-9 && cacheRccChopIndex[idx].MostrarGuia == mostrarGuia && cacheRccChopIndex[idx].EqualsInput(input))
						return cacheRccChopIndex[idx];
			return CacheIndicator<RccChopIndex>(new RccChopIndex() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccChopIndex);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccChopIndex RccChopIndex(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccChopIndex(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccChopIndex RccChopIndex(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccChopIndex(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccChopIndex RccChopIndex(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccChopIndex(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccChopIndex RccChopIndex(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccChopIndex(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
