// RCC Zona Pullback EMA 20 para NinjaTrader 8.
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
	public class RccPullbackZone : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Zona Pullback EMA 20";
				Description = "Dibuja la zona institucional EMA 20 ± 0.5 ATR para entradas en retrocesos ordenados. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				Multiplier = 0.5;
				AddPlot(new Stroke(Brushes.Gold, 2), PlotStyle.Line, "EMA");
				AddPlot(Brushes.SteelBlue, "ZoneHigh");
				AddPlot(Brushes.SteelBlue, "ZoneLow");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccPullbackZoneGuia", "RCC Zona Pullback EMA 20\nCampos: Periodo=20 | Factor=0.5\nEsperado: Dibuja la zona institucional EMA 20 ± 0.5 ATR para entradas en retrocesos ordenados.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			double e = EMA(Period)[0];
			double b = ATR(Period)[0] * Multiplier;
			Values[0][0] = e;
			Values[1][0] = e + b;
			Values[2][0] = e - b;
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
		private RccPullbackZone[] cacheRccPullbackZone;
		public RccPullbackZone RccPullbackZone(int period, double multiplier, bool mostrarGuia)
		{
			return RccPullbackZone(Input, period, multiplier, mostrarGuia);
		}

		public RccPullbackZone RccPullbackZone(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccPullbackZone != null)
				for (int idx = 0; idx < cacheRccPullbackZone.Length; idx++)
					if (cacheRccPullbackZone[idx] != null && cacheRccPullbackZone[idx].Period == period && Math.Abs(cacheRccPullbackZone[idx].Multiplier - multiplier) < 1e-9 && cacheRccPullbackZone[idx].MostrarGuia == mostrarGuia && cacheRccPullbackZone[idx].EqualsInput(input))
						return cacheRccPullbackZone[idx];
			return CacheIndicator<RccPullbackZone>(new RccPullbackZone() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccPullbackZone);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccPullbackZone RccPullbackZone(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccPullbackZone(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccPullbackZone RccPullbackZone(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccPullbackZone(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccPullbackZone RccPullbackZone(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccPullbackZone(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccPullbackZone RccPullbackZone(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccPullbackZone(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
