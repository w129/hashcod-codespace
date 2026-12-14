// RCC PPO Porcentual para NinjaTrader 8.
// Categoria: Momento | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccPpoSpread : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC PPO Porcentual";
				Description = "Percentage Price Oscillator comparable entre distintos instrumentos y niveles de precio. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				FastPeriod = 12;
				SlowPeriod = 26;
				SignalPeriod = 9;
				AddPlot(Brushes.RoyalBlue, "PPO");
				AddPlot(Brushes.DarkOrange, "Signal");
				AddLine(Brushes.Gray, 0, "Cero");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccPpoSpreadGuia", "RCC PPO Porcentual\nCampos: Rapida=12 | Lenta=26 | Senal=9\nEsperado: Percentage Price Oscillator comparable entre distintos instrumentos y niveles de precio.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < SlowPeriod + SignalPeriod) return;
			double s = EMA(SlowPeriod)[0];
			double ppo = Math.Abs(s) > 1e-9 ? ((EMA(FastPeriod)[0] - s) / s) * 100.0 : 0.0;
			Values[0][0] = ppo;
			Values[1][0] = EMA(Values[0], SignalPeriod)[0];
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Rapida", Order = 1, GroupName = "Parametros")]
		public int FastPeriod { get; set; }
		[NinjaScriptProperty]
		[Range(5, int.MaxValue)]
		[Display(Name = "Lenta", Order = 2, GroupName = "Parametros")]
		public int SlowPeriod { get; set; }
		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Senal", Order = 3, GroupName = "Parametros")]
		public int SignalPeriod { get; set; }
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
		private RccPpoSpread[] cacheRccPpoSpread;
		public RccPpoSpread RccPpoSpread(int fastPeriod, int slowPeriod, int signalPeriod, bool mostrarGuia)
		{
			return RccPpoSpread(Input, fastPeriod, slowPeriod, signalPeriod, mostrarGuia);
		}

		public RccPpoSpread RccPpoSpread(ISeries<double> input, int fastPeriod, int slowPeriod, int signalPeriod, bool mostrarGuia)
		{
			if (cacheRccPpoSpread != null)
				for (int idx = 0; idx < cacheRccPpoSpread.Length; idx++)
					if (cacheRccPpoSpread[idx] != null && cacheRccPpoSpread[idx].FastPeriod == fastPeriod && cacheRccPpoSpread[idx].SlowPeriod == slowPeriod && cacheRccPpoSpread[idx].SignalPeriod == signalPeriod && cacheRccPpoSpread[idx].MostrarGuia == mostrarGuia && cacheRccPpoSpread[idx].EqualsInput(input))
						return cacheRccPpoSpread[idx];
			return CacheIndicator<RccPpoSpread>(new RccPpoSpread() { FastPeriod = fastPeriod, SlowPeriod = slowPeriod, SignalPeriod = signalPeriod, MostrarGuia = mostrarGuia }, input, ref cacheRccPpoSpread);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccPpoSpread RccPpoSpread(int fastPeriod, int slowPeriod, int signalPeriod, bool mostrarGuia)
		{
			return indicator.RccPpoSpread(Input, fastPeriod, slowPeriod, signalPeriod, mostrarGuia);
		}

		public Indicators.RccPpoSpread RccPpoSpread(ISeries<double> input, int fastPeriod, int slowPeriod, int signalPeriod, bool mostrarGuia)
		{
			return indicator.RccPpoSpread(input, fastPeriod, slowPeriod, signalPeriod, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccPpoSpread RccPpoSpread(int fastPeriod, int slowPeriod, int signalPeriod, bool mostrarGuia)
		{
			return indicator.RccPpoSpread(Input, fastPeriod, slowPeriod, signalPeriod, mostrarGuia);
		}

		public Indicators.RccPpoSpread RccPpoSpread(ISeries<double> input, int fastPeriod, int slowPeriod, int signalPeriod, bool mostrarGuia)
		{
			return indicator.RccPpoSpread(input, fastPeriod, slowPeriod, signalPeriod, mostrarGuia);
		}
	}
}
#endregion
