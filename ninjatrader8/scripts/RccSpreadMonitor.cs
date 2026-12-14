// RCC Monitor de Spread para NinjaTrader 8.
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
	public class RccSpreadMonitor : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Monitor de Spread";
				Description = "Muestra en vivo el spread Bid-Ask en ticks y en dólares por contrato (ideal Forex/Futuros). No envia ordenes.";
				Calculate = Calculate.OnEachTick;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 1;
				Multiplier = 1;
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccSpreadMonitorGuia", "RCC Monitor de Spread\nCampos: Periodo=1 | Factor=1\nEsperado: Muestra en vivo el spread Bid-Ask en ticks y en dólares por contrato (ideal Forex/Futuros).", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			double ask = GetCurrentAsk();
			double bid = GetCurrentBid();
			double spr = ask > 0 && bid > 0 ? Math.Max(0.0, ask - bid) : TickSize;
			double ticks = spr / Math.Max(1e-9, TickSize);
			double usd = spr * Instrument.MasterInstrument.PointValue;
			string txt = string.Format(CultureInfo.InvariantCulture, "Spread: {0:0.0} ticks (${1:0.00})", ticks, usd);
			Draw.TextFixed(this, "RccSpreadMonitor", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.Black, Brushes.White, 96);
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
		private RccSpreadMonitor[] cacheRccSpreadMonitor;
		public RccSpreadMonitor RccSpreadMonitor(int period, double multiplier, bool mostrarGuia)
		{
			return RccSpreadMonitor(Input, period, multiplier, mostrarGuia);
		}

		public RccSpreadMonitor RccSpreadMonitor(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccSpreadMonitor != null)
				for (int idx = 0; idx < cacheRccSpreadMonitor.Length; idx++)
					if (cacheRccSpreadMonitor[idx] != null && cacheRccSpreadMonitor[idx].Period == period && Math.Abs(cacheRccSpreadMonitor[idx].Multiplier - multiplier) < 1e-9 && cacheRccSpreadMonitor[idx].MostrarGuia == mostrarGuia && cacheRccSpreadMonitor[idx].EqualsInput(input))
						return cacheRccSpreadMonitor[idx];
			return CacheIndicator<RccSpreadMonitor>(new RccSpreadMonitor() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccSpreadMonitor);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccSpreadMonitor RccSpreadMonitor(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSpreadMonitor(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccSpreadMonitor RccSpreadMonitor(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSpreadMonitor(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccSpreadMonitor RccSpreadMonitor(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSpreadMonitor(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccSpreadMonitor RccSpreadMonitor(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSpreadMonitor(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
