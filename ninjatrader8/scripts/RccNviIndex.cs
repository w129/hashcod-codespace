// RCC Negative Volume Index para NinjaTrader 8.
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
	public class RccNviIndex : Indicator
	{
		private Series<double> nvi;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Negative Volume Index";
				Description = "Rastrea el movimiento en días/barras donde el volumen cae (flujo institucional tranquilo). No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				SignalPeriod = 25;
				AddPlot(Brushes.RoyalBlue, "NVI");
				AddPlot(Brushes.DarkOrange, "Signal");
				MostrarGuia = true;
			}
			else if (State == State.DataLoaded)
			{
				nvi = new Series<double>(this);
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccNviIndexGuia", "RCC Negative Volume Index\nCampos: Periodo senal=25\nEsperado: Rastrea el movimiento en días/barras donde el volumen cae (flujo institucional tranquilo).", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < 1 || Math.Abs(Close[1]) < 1e-9) { nvi[0] = 1000.0; return; }
			nvi[0] = Volume[0] < Volume[1] ? nvi[1] * (1.0 + (Close[0] - Close[1]) / Close[1]) : nvi[1];
			Values[0][0] = nvi[0];
			Values[1][0] = EMA(nvi, SignalPeriod)[0];
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo senal", Order = 1, GroupName = "Parametros")]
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
		private RccNviIndex[] cacheRccNviIndex;
		public RccNviIndex RccNviIndex(int signalPeriod, bool mostrarGuia)
		{
			return RccNviIndex(Input, signalPeriod, mostrarGuia);
		}

		public RccNviIndex RccNviIndex(ISeries<double> input, int signalPeriod, bool mostrarGuia)
		{
			if (cacheRccNviIndex != null)
				for (int idx = 0; idx < cacheRccNviIndex.Length; idx++)
					if (cacheRccNviIndex[idx] != null && cacheRccNviIndex[idx].SignalPeriod == signalPeriod && cacheRccNviIndex[idx].MostrarGuia == mostrarGuia && cacheRccNviIndex[idx].EqualsInput(input))
						return cacheRccNviIndex[idx];
			return CacheIndicator<RccNviIndex>(new RccNviIndex() { SignalPeriod = signalPeriod, MostrarGuia = mostrarGuia }, input, ref cacheRccNviIndex);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccNviIndex RccNviIndex(int signalPeriod, bool mostrarGuia)
		{
			return indicator.RccNviIndex(Input, signalPeriod, mostrarGuia);
		}

		public Indicators.RccNviIndex RccNviIndex(ISeries<double> input, int signalPeriod, bool mostrarGuia)
		{
			return indicator.RccNviIndex(input, signalPeriod, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccNviIndex RccNviIndex(int signalPeriod, bool mostrarGuia)
		{
			return indicator.RccNviIndex(Input, signalPeriod, mostrarGuia);
		}

		public Indicators.RccNviIndex RccNviIndex(ISeries<double> input, int signalPeriod, bool mostrarGuia)
		{
			return indicator.RccNviIndex(input, signalPeriod, mostrarGuia);
		}
	}
}
#endregion
