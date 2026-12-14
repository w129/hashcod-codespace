// RCC Puntaje de Tendencia para NinjaTrader 8.
// Categoria: Tendencia | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccTrendScore : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Puntaje de Tendencia";
				Description = "Puntuación de -10 a +10 comparando el cierre actual con los últimos 10 cierres históricos. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Lookback = 10;
				AddPlot(new Stroke(Brushes.Gold, 2), PlotStyle.Bar, "Score");
				AddLine(Brushes.Gray, 0, "Neutral");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccTrendScoreGuia", "RCC Puntaje de Tendencia\nCampos: Barras evaluadas=10\nEsperado: Puntuación de -10 a +10 comparando el cierre actual con los últimos 10 cierres históricos.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Lookback) return;
			int score = 0;
			for (int i = 1; i <= Lookback; i++) score += Close[0] >= Close[i] ? 1 : -1;
			Values[0][0] = score;
			PlotBrushes[0][0] = score >= 0 ? Brushes.ForestGreen : Brushes.Crimson;
		}

		[NinjaScriptProperty]
		[Range(3, int.MaxValue)]
		[Display(Name = "Barras evaluadas", Order = 1, GroupName = "Parametros")]
		public int Lookback { get; set; }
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
		private RccTrendScore[] cacheRccTrendScore;
		public RccTrendScore RccTrendScore(int lookback, bool mostrarGuia)
		{
			return RccTrendScore(Input, lookback, mostrarGuia);
		}

		public RccTrendScore RccTrendScore(ISeries<double> input, int lookback, bool mostrarGuia)
		{
			if (cacheRccTrendScore != null)
				for (int idx = 0; idx < cacheRccTrendScore.Length; idx++)
					if (cacheRccTrendScore[idx] != null && cacheRccTrendScore[idx].Lookback == lookback && cacheRccTrendScore[idx].MostrarGuia == mostrarGuia && cacheRccTrendScore[idx].EqualsInput(input))
						return cacheRccTrendScore[idx];
			return CacheIndicator<RccTrendScore>(new RccTrendScore() { Lookback = lookback, MostrarGuia = mostrarGuia }, input, ref cacheRccTrendScore);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccTrendScore RccTrendScore(int lookback, bool mostrarGuia)
		{
			return indicator.RccTrendScore(Input, lookback, mostrarGuia);
		}

		public Indicators.RccTrendScore RccTrendScore(ISeries<double> input, int lookback, bool mostrarGuia)
		{
			return indicator.RccTrendScore(input, lookback, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccTrendScore RccTrendScore(int lookback, bool mostrarGuia)
		{
			return indicator.RccTrendScore(Input, lookback, mostrarGuia);
		}

		public Indicators.RccTrendScore RccTrendScore(ISeries<double> input, int lookback, bool mostrarGuia)
		{
			return indicator.RccTrendScore(input, lookback, mostrarGuia);
		}
	}
}
#endregion
