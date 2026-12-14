// RCC Cuadrante Tendencia×Momento para NinjaTrader 8.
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
	public class RccMomentumRegime : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Cuadrante Tendencia×Momento";
				Description = "Clasifica el mercado en 4 estados: Impulso (+2), Pausa (+1), Rebote (-1) o Caída (-2). No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				Multiplier = 1;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, "Cuadrante");
				AddLine(Brushes.Gray, 0, "0");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccMomentumRegimeGuia", "RCC Cuadrante Tendencia×Momento\nCampos: Periodo=20 | Factor=1\nEsperado: Clasifica el mercado en 4 estados: Impulso (+2), Pausa (+1), Rebote (-1) o Caída (-2).", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period + 2) return;
			bool upTrend = Close[0] > EMA(Period)[0];
			bool upMom = RSI(14, 3)[0] >= 50.0;
			int q = upTrend ? (upMom ? 2 : 1) : (upMom ? -1 : -2);
			Values[0][0] = q;
			PlotBrushes[0][0] = q > 0 ? Brushes.ForestGreen : Brushes.Crimson;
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
		private RccMomentumRegime[] cacheRccMomentumRegime;
		public RccMomentumRegime RccMomentumRegime(int period, double multiplier, bool mostrarGuia)
		{
			return RccMomentumRegime(Input, period, multiplier, mostrarGuia);
		}

		public RccMomentumRegime RccMomentumRegime(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccMomentumRegime != null)
				for (int idx = 0; idx < cacheRccMomentumRegime.Length; idx++)
					if (cacheRccMomentumRegime[idx] != null && cacheRccMomentumRegime[idx].Period == period && Math.Abs(cacheRccMomentumRegime[idx].Multiplier - multiplier) < 1e-9 && cacheRccMomentumRegime[idx].MostrarGuia == mostrarGuia && cacheRccMomentumRegime[idx].EqualsInput(input))
						return cacheRccMomentumRegime[idx];
			return CacheIndicator<RccMomentumRegime>(new RccMomentumRegime() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccMomentumRegime);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccMomentumRegime RccMomentumRegime(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccMomentumRegime(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccMomentumRegime RccMomentumRegime(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccMomentumRegime(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccMomentumRegime RccMomentumRegime(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccMomentumRegime(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccMomentumRegime RccMomentumRegime(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccMomentumRegime(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
