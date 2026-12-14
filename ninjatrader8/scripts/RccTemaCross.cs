// RCC Cruce TEMA para NinjaTrader 8.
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
	public class RccTemaCross : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Cruce TEMA";
				Description = "Cruce de dos Triple EMA (9 y 21) para entradas tempranas con menor retardo. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				FastPeriod = 9;
				SlowPeriod = 21;
				AddPlot(Brushes.ForestGreen, "TEMA Rapida");
				AddPlot(Brushes.Crimson, "TEMA Lenta");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccTemaCrossGuia", "RCC Cruce TEMA\nCampos: Periodo rapido=9 | Periodo lento=21\nEsperado: Cruce de dos Triple EMA (9 y 21) para entradas tempranas con menor retardo.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < SlowPeriod + 2) return;
			double f = TEMA(FastPeriod)[0];
			double s = TEMA(SlowPeriod)[0];
			Values[0][0] = f;
			Values[1][0] = s;
			if (CrossAbove(TEMA(FastPeriod), TEMA(SlowPeriod), 1))
				Draw.ArrowUp(this, "Up" + CurrentBar, false, 0, Low[0] - TickSize * 4, Brushes.ForestGreen);
			else if (CrossBelow(TEMA(FastPeriod), TEMA(SlowPeriod), 1))
				Draw.ArrowDown(this, "Dn" + CurrentBar, false, 0, High[0] + TickSize * 4, Brushes.Crimson);
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo rapido", Order = 1, GroupName = "Parametros")]
		public int FastPeriod { get; set; }
		[NinjaScriptProperty]
		[Range(3, int.MaxValue)]
		[Display(Name = "Periodo lento", Order = 2, GroupName = "Parametros")]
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
		private RccTemaCross[] cacheRccTemaCross;
		public RccTemaCross RccTemaCross(int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return RccTemaCross(Input, fastPeriod, slowPeriod, mostrarGuia);
		}

		public RccTemaCross RccTemaCross(ISeries<double> input, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			if (cacheRccTemaCross != null)
				for (int idx = 0; idx < cacheRccTemaCross.Length; idx++)
					if (cacheRccTemaCross[idx] != null && cacheRccTemaCross[idx].FastPeriod == fastPeriod && cacheRccTemaCross[idx].SlowPeriod == slowPeriod && cacheRccTemaCross[idx].MostrarGuia == mostrarGuia && cacheRccTemaCross[idx].EqualsInput(input))
						return cacheRccTemaCross[idx];
			return CacheIndicator<RccTemaCross>(new RccTemaCross() { FastPeriod = fastPeriod, SlowPeriod = slowPeriod, MostrarGuia = mostrarGuia }, input, ref cacheRccTemaCross);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccTemaCross RccTemaCross(int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccTemaCross(Input, fastPeriod, slowPeriod, mostrarGuia);
		}

		public Indicators.RccTemaCross RccTemaCross(ISeries<double> input, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccTemaCross(input, fastPeriod, slowPeriod, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccTemaCross RccTemaCross(int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccTemaCross(Input, fastPeriod, slowPeriod, mostrarGuia);
		}

		public Indicators.RccTemaCross RccTemaCross(ISeries<double> input, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccTemaCross(input, fastPeriod, slowPeriod, mostrarGuia);
		}
	}
}
#endregion
