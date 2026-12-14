// RCC Mass Index Reversión para NinjaTrader 8.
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
	public class RccMassIndex : Indicator
	{
		private Series<double> rng;
		private Series<double> e1;
		private Series<double> ratioS;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Mass Index Reversión";
				Description = "Suma de razones EMA del rango para detectar abultamientos de reversión sobre 27. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				EmaPeriod = 9;
				SumPeriod = 25;
				AddPlot(Brushes.RoyalBlue, "MassIndex");
				AddLine(Brushes.Crimson, 27.0, "Bulge 27");
				AddLine(Brushes.ForestGreen, 26.5, "Trigger 26.5");
				MostrarGuia = true;
			}
			else if (State == State.DataLoaded)
			{
				rng = new Series<double>(this);
				e1 = new Series<double>(this);
				ratioS = new Series<double>(this);
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccMassIndexGuia", "RCC Mass Index Reversión\nCampos: EMA=9 | Suma=25\nEsperado: Suma de razones EMA del rango para detectar abultamientos de reversión sobre 27.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			rng[0] = Math.Max(TickSize, High[0] - Low[0]);
			e1[0] = EMA(rng, EmaPeriod)[0];
			double e2 = EMA(e1, EmaPeriod)[0];
			ratioS[0] = e2 > 1e-9 ? e1[0] / e2 : 1.0;
			if (CurrentBar < SumPeriod + EmaPeriod) return;
			double sum = 0.0;
			for (int i = 0; i < SumPeriod; i++) sum += ratioS[i];
			Values[0][0] = sum;
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "EMA", Order = 1, GroupName = "Parametros")]
		public int EmaPeriod { get; set; }
		[NinjaScriptProperty]
		[Range(5, int.MaxValue)]
		[Display(Name = "Suma", Order = 2, GroupName = "Parametros")]
		public int SumPeriod { get; set; }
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
		private RccMassIndex[] cacheRccMassIndex;
		public RccMassIndex RccMassIndex(int emaPeriod, int sumPeriod, bool mostrarGuia)
		{
			return RccMassIndex(Input, emaPeriod, sumPeriod, mostrarGuia);
		}

		public RccMassIndex RccMassIndex(ISeries<double> input, int emaPeriod, int sumPeriod, bool mostrarGuia)
		{
			if (cacheRccMassIndex != null)
				for (int idx = 0; idx < cacheRccMassIndex.Length; idx++)
					if (cacheRccMassIndex[idx] != null && cacheRccMassIndex[idx].EmaPeriod == emaPeriod && cacheRccMassIndex[idx].SumPeriod == sumPeriod && cacheRccMassIndex[idx].MostrarGuia == mostrarGuia && cacheRccMassIndex[idx].EqualsInput(input))
						return cacheRccMassIndex[idx];
			return CacheIndicator<RccMassIndex>(new RccMassIndex() { EmaPeriod = emaPeriod, SumPeriod = sumPeriod, MostrarGuia = mostrarGuia }, input, ref cacheRccMassIndex);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccMassIndex RccMassIndex(int emaPeriod, int sumPeriod, bool mostrarGuia)
		{
			return indicator.RccMassIndex(Input, emaPeriod, sumPeriod, mostrarGuia);
		}

		public Indicators.RccMassIndex RccMassIndex(ISeries<double> input, int emaPeriod, int sumPeriod, bool mostrarGuia)
		{
			return indicator.RccMassIndex(input, emaPeriod, sumPeriod, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccMassIndex RccMassIndex(int emaPeriod, int sumPeriod, bool mostrarGuia)
		{
			return indicator.RccMassIndex(Input, emaPeriod, sumPeriod, mostrarGuia);
		}

		public Indicators.RccMassIndex RccMassIndex(ISeries<double> input, int emaPeriod, int sumPeriod, bool mostrarGuia)
		{
			return indicator.RccMassIndex(input, emaPeriod, sumPeriod, mostrarGuia);
		}
	}
}
#endregion
