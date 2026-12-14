// RCC Régimen de Volatilidad para NinjaTrader 8.
// Categoria: Volatilidad | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccVolRegime : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Régimen de Volatilidad";
				Description = "Clasifica el mercado en baja (-1), normal (0) o alta volatilidad (+1) según ATR rápido/lento. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				FastPeriod = 10;
				SlowPeriod = 50;
				AddPlot(new Stroke(Brushes.Gold, 2), PlotStyle.Bar, "Regimen");
				AddLine(Brushes.Gray, 0, "Normal");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccVolRegimeGuia", "RCC Régimen de Volatilidad\nCampos: ATR rapido=10 | ATR lento=50\nEsperado: Clasifica el mercado en baja (-1), normal (0) o alta volatilidad (+1) según ATR rápido/lento.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < SlowPeriod + 1) return;
			double ratio = ATR(FastPeriod)[0] / Math.Max(TickSize, ATR(SlowPeriod)[0]);
			int reg = ratio > 1.25 ? 1 : (ratio < 0.80 ? -1 : 0);
			Values[0][0] = reg;
			PlotBrushes[0][0] = reg > 0 ? Brushes.Crimson : (reg < 0 ? Brushes.SteelBlue : Brushes.Gray);
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "ATR rapido", Order = 1, GroupName = "Parametros")]
		public int FastPeriod { get; set; }
		[NinjaScriptProperty]
		[Range(10, int.MaxValue)]
		[Display(Name = "ATR lento", Order = 2, GroupName = "Parametros")]
		public int SlowPeriod { get; set; }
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
		private RccVolRegime[] cacheRccVolRegime;
		public RccVolRegime RccVolRegime(int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return RccVolRegime(Input, fastPeriod, slowPeriod, mostrarGuia);
		}

		public RccVolRegime RccVolRegime(ISeries<double> input, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			if (cacheRccVolRegime != null)
				for (int idx = 0; idx < cacheRccVolRegime.Length; idx++)
					if (cacheRccVolRegime[idx] != null && cacheRccVolRegime[idx].FastPeriod == fastPeriod && cacheRccVolRegime[idx].SlowPeriod == slowPeriod && cacheRccVolRegime[idx].MostrarGuia == mostrarGuia && cacheRccVolRegime[idx].EqualsInput(input))
						return cacheRccVolRegime[idx];
			return CacheIndicator<RccVolRegime>(new RccVolRegime() { FastPeriod = fastPeriod, SlowPeriod = slowPeriod, MostrarGuia = mostrarGuia }, input, ref cacheRccVolRegime);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccVolRegime RccVolRegime(int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccVolRegime(Input, fastPeriod, slowPeriod, mostrarGuia);
		}

		public Indicators.RccVolRegime RccVolRegime(ISeries<double> input, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccVolRegime(input, fastPeriod, slowPeriod, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccVolRegime RccVolRegime(int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccVolRegime(Input, fastPeriod, slowPeriod, mostrarGuia);
		}

		public Indicators.RccVolRegime RccVolRegime(ISeries<double> input, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccVolRegime(input, fastPeriod, slowPeriod, mostrarGuia);
		}
	}
}
#endregion
