// RCC Oscilador Klinger para NinjaTrader 8.
// Categoria: Volumen | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccKlingerOsc : Indicator
	{
		private Series<double> vf;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Oscilador Klinger";
				Description = "KVO de flujo de volumen de largo vs corto plazo con línea de señal EMA 13. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				FastPeriod = 34;
				SlowPeriod = 55;
				SignalPeriod = 13;
				AddPlot(Brushes.RoyalBlue, "KVO");
				AddPlot(Brushes.DarkOrange, "Signal");
				AddLine(Brushes.Gray, 0, "Cero");
				MostrarGuia = true;
			}
			else if (State == State.DataLoaded)
			{
				vf = new Series<double>(this);
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccKlingerOscGuia", "RCC Oscilador Klinger\nCampos: Rapida=34 | Lenta=55 | Senal=13\nEsperado: KVO de flujo de volumen de largo vs corto plazo con línea de señal EMA 13.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < 1) { vf[0] = 0; return; }
			double hlc0 = High[0] + Low[0] + Close[0];
			double hlc1 = High[1] + Low[1] + Close[1];
			double trend = hlc0 >= hlc1 ? 1.0 : -1.0;
			vf[0] = Volume[0] * trend;
			if (CurrentBar < SlowPeriod) return;
			double kvo = EMA(vf, FastPeriod)[0] - EMA(vf, SlowPeriod)[0];
			Values[0][0] = kvo;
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
		private RccKlingerOsc[] cacheRccKlingerOsc;
		public RccKlingerOsc RccKlingerOsc(int fastPeriod, int slowPeriod, int signalPeriod, bool mostrarGuia)
		{
			return RccKlingerOsc(Input, fastPeriod, slowPeriod, signalPeriod, mostrarGuia);
		}

		public RccKlingerOsc RccKlingerOsc(ISeries<double> input, int fastPeriod, int slowPeriod, int signalPeriod, bool mostrarGuia)
		{
			if (cacheRccKlingerOsc != null)
				for (int idx = 0; idx < cacheRccKlingerOsc.Length; idx++)
					if (cacheRccKlingerOsc[idx] != null && cacheRccKlingerOsc[idx].FastPeriod == fastPeriod && cacheRccKlingerOsc[idx].SlowPeriod == slowPeriod && cacheRccKlingerOsc[idx].SignalPeriod == signalPeriod && cacheRccKlingerOsc[idx].MostrarGuia == mostrarGuia && cacheRccKlingerOsc[idx].EqualsInput(input))
						return cacheRccKlingerOsc[idx];
			return CacheIndicator<RccKlingerOsc>(new RccKlingerOsc() { FastPeriod = fastPeriod, SlowPeriod = slowPeriod, SignalPeriod = signalPeriod, MostrarGuia = mostrarGuia }, input, ref cacheRccKlingerOsc);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccKlingerOsc RccKlingerOsc(int fastPeriod, int slowPeriod, int signalPeriod, bool mostrarGuia)
		{
			return indicator.RccKlingerOsc(Input, fastPeriod, slowPeriod, signalPeriod, mostrarGuia);
		}

		public Indicators.RccKlingerOsc RccKlingerOsc(ISeries<double> input, int fastPeriod, int slowPeriod, int signalPeriod, bool mostrarGuia)
		{
			return indicator.RccKlingerOsc(input, fastPeriod, slowPeriod, signalPeriod, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccKlingerOsc RccKlingerOsc(int fastPeriod, int slowPeriod, int signalPeriod, bool mostrarGuia)
		{
			return indicator.RccKlingerOsc(Input, fastPeriod, slowPeriod, signalPeriod, mostrarGuia);
		}

		public Indicators.RccKlingerOsc RccKlingerOsc(ISeries<double> input, int fastPeriod, int slowPeriod, int signalPeriod, bool mostrarGuia)
		{
			return indicator.RccKlingerOsc(input, fastPeriod, slowPeriod, signalPeriod, mostrarGuia);
		}
	}
}
#endregion
