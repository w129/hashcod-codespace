// RCC Brújula Apertura + VWAP para NinjaTrader 8.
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
	public class RccMultiLevelPivot : Indicator
	{
		private double cumPv, cumVol, sOpen;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Brújula Apertura + VWAP";
				Description = "Resumen visual en vivo de la posición del precio frente a Apertura, VWAP y EMA 20. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				Multiplier = 1;
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccMultiLevelPivotGuia", "RCC Brújula Apertura + VWAP\nCampos: Periodo=20 | Factor=1\nEsperado: Resumen visual en vivo de la posición del precio frente a Apertura, VWAP y EMA 20.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (Bars.IsFirstBarOfSession || CurrentBar == 0) { cumPv = 0; cumVol = 0; sOpen = Open[0]; }
			double tp = (High[0] + Low[0] + Close[0]) / 3.0;
			double v = Math.Max(1.0, Volume[0]);
			cumPv += tp * v; cumVol += v;
			if (CurrentBar < Period) return;
			double vwap = cumPv / cumVol;
			double ema = EMA(Period)[0];
			string txt = string.Format(CultureInfo.InvariantCulture, "Apertura:{0} | VWAP:{1} | EMA:{2}", Close[0] >= sOpen ? "+" : "-", Close[0] >= vwap ? "+" : "-", Close[0] >= ema ? "+" : "-");
			Draw.TextFixed(this, "RccMultiLevelPivot", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.Black, Brushes.White, 96);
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
		private RccMultiLevelPivot[] cacheRccMultiLevelPivot;
		public RccMultiLevelPivot RccMultiLevelPivot(int period, double multiplier, bool mostrarGuia)
		{
			return RccMultiLevelPivot(Input, period, multiplier, mostrarGuia);
		}

		public RccMultiLevelPivot RccMultiLevelPivot(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccMultiLevelPivot != null)
				for (int idx = 0; idx < cacheRccMultiLevelPivot.Length; idx++)
					if (cacheRccMultiLevelPivot[idx] != null && cacheRccMultiLevelPivot[idx].Period == period && Math.Abs(cacheRccMultiLevelPivot[idx].Multiplier - multiplier) < 1e-9 && cacheRccMultiLevelPivot[idx].MostrarGuia == mostrarGuia && cacheRccMultiLevelPivot[idx].EqualsInput(input))
						return cacheRccMultiLevelPivot[idx];
			return CacheIndicator<RccMultiLevelPivot>(new RccMultiLevelPivot() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccMultiLevelPivot);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccMultiLevelPivot RccMultiLevelPivot(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccMultiLevelPivot(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccMultiLevelPivot RccMultiLevelPivot(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccMultiLevelPivot(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccMultiLevelPivot RccMultiLevelPivot(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccMultiLevelPivot(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccMultiLevelPivot RccMultiLevelPivot(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccMultiLevelPivot(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
