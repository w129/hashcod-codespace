// RCC Agotamiento ADR para NinjaTrader 8.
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
	public class RccAdrExhaustion : Indicator
	{
		private readonly List<double> dayRanges = new List<double>();
		private double sHigh, sLow, sOpen;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Agotamiento ADR";
				Description = "Proyecta sobre el gráfico los límites diarios de agotamiento basados en ADR 10. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 10;
				Multiplier = 1;
				AddPlot(Brushes.Crimson, "ADR High");
				AddPlot(Brushes.ForestGreen, "ADR Low");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccAdrExhaustionGuia", "RCC Agotamiento ADR\nCampos: Periodo=10 | Factor=1\nEsperado: Proyecta sobre el gráfico los límites diarios de agotamiento basados en ADR 10.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar == 0) { sHigh = High[0]; sLow = Low[0]; sOpen = Open[0]; return; }
			if (Bars.IsFirstBarOfSession) { dayRanges.Add(sHigh - sLow); if (dayRanges.Count > Period) dayRanges.RemoveAt(0); sHigh = High[0]; sLow = Low[0]; sOpen = Open[0]; }
			else { if (High[0] > sHigh) sHigh = High[0]; if (Low[0] < sLow) sLow = Low[0]; }
			if (dayRanges.Count == 0) return;
			double sum = 0; foreach (double r in dayRanges) sum += r;
			double adr = (sum / dayRanges.Count) * Multiplier;
			Values[0][0] = sLow + adr;
			Values[1][0] = sHigh - adr;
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
		private RccAdrExhaustion[] cacheRccAdrExhaustion;
		public RccAdrExhaustion RccAdrExhaustion(int period, double multiplier, bool mostrarGuia)
		{
			return RccAdrExhaustion(Input, period, multiplier, mostrarGuia);
		}

		public RccAdrExhaustion RccAdrExhaustion(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccAdrExhaustion != null)
				for (int idx = 0; idx < cacheRccAdrExhaustion.Length; idx++)
					if (cacheRccAdrExhaustion[idx] != null && cacheRccAdrExhaustion[idx].Period == period && Math.Abs(cacheRccAdrExhaustion[idx].Multiplier - multiplier) < 1e-9 && cacheRccAdrExhaustion[idx].MostrarGuia == mostrarGuia && cacheRccAdrExhaustion[idx].EqualsInput(input))
						return cacheRccAdrExhaustion[idx];
			return CacheIndicator<RccAdrExhaustion>(new RccAdrExhaustion() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccAdrExhaustion);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccAdrExhaustion RccAdrExhaustion(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccAdrExhaustion(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccAdrExhaustion RccAdrExhaustion(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccAdrExhaustion(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccAdrExhaustion RccAdrExhaustion(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccAdrExhaustion(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccAdrExhaustion RccAdrExhaustion(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccAdrExhaustion(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
