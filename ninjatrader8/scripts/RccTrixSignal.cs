// RCC TRIX Triple Suavizado para NinjaTrader 8.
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
	public class RccTrixSignal : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC TRIX Triple Suavizado";
				Description = "Oscilador de triple media exponencial con línea de señal para eliminar falsos quiebres. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 15;
				SignalPeriod = 9;
				AddPlot(Brushes.RoyalBlue, "TRIX");
				AddPlot(Brushes.DarkOrange, "Signal");
				AddLine(Brushes.Gray, 0, "Cero");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccTrixSignalGuia", "RCC TRIX Triple Suavizado\nCampos: Periodo TRIX=15 | Senal=9\nEsperado: Oscilador de triple media exponencial con línea de señal para eliminar falsos quiebres.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period * 2) return;
			var t = TRIX(Period, SignalPeriod);
			Values[0][0] = t.Default[0];
			Values[1][0] = t.Signal[0];
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo TRIX", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Senal", Order = 2, GroupName = "Parametros")]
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
		private RccTrixSignal[] cacheRccTrixSignal;
		public RccTrixSignal RccTrixSignal(int period, int signalPeriod, bool mostrarGuia)
		{
			return RccTrixSignal(Input, period, signalPeriod, mostrarGuia);
		}

		public RccTrixSignal RccTrixSignal(ISeries<double> input, int period, int signalPeriod, bool mostrarGuia)
		{
			if (cacheRccTrixSignal != null)
				for (int idx = 0; idx < cacheRccTrixSignal.Length; idx++)
					if (cacheRccTrixSignal[idx] != null && cacheRccTrixSignal[idx].Period == period && cacheRccTrixSignal[idx].SignalPeriod == signalPeriod && cacheRccTrixSignal[idx].MostrarGuia == mostrarGuia && cacheRccTrixSignal[idx].EqualsInput(input))
						return cacheRccTrixSignal[idx];
			return CacheIndicator<RccTrixSignal>(new RccTrixSignal() { Period = period, SignalPeriod = signalPeriod, MostrarGuia = mostrarGuia }, input, ref cacheRccTrixSignal);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccTrixSignal RccTrixSignal(int period, int signalPeriod, bool mostrarGuia)
		{
			return indicator.RccTrixSignal(Input, period, signalPeriod, mostrarGuia);
		}

		public Indicators.RccTrixSignal RccTrixSignal(ISeries<double> input, int period, int signalPeriod, bool mostrarGuia)
		{
			return indicator.RccTrixSignal(input, period, signalPeriod, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccTrixSignal RccTrixSignal(int period, int signalPeriod, bool mostrarGuia)
		{
			return indicator.RccTrixSignal(Input, period, signalPeriod, mostrarGuia);
		}

		public Indicators.RccTrixSignal RccTrixSignal(ISeries<double> input, int period, int signalPeriod, bool mostrarGuia)
		{
			return indicator.RccTrixSignal(input, period, signalPeriod, mostrarGuia);
		}
	}
}
#endregion
