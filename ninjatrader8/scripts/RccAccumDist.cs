// RCC Acumulación/Distribución para NinjaTrader 8.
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
	public class RccAccumDist : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Acumulación/Distribución";
				Description = "Línea A/D clásica con media móvil de señal para detectar divergencias. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				SignalPeriod = 20;
				AddPlot(Brushes.RoyalBlue, "ADL");
				AddPlot(Brushes.DarkOrange, "Signal");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccAccumDistGuia", "RCC Acumulación/Distribución\nCampos: Periodo senal=20\nEsperado: Línea A/D clásica con media móvil de señal para detectar divergencias.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < SignalPeriod) return;
			Values[0][0] = ADL()[0];
			Values[1][0] = EMA(ADL(), SignalPeriod)[0];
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
		private RccAccumDist[] cacheRccAccumDist;
		public RccAccumDist RccAccumDist(int signalPeriod, bool mostrarGuia)
		{
			return RccAccumDist(Input, signalPeriod, mostrarGuia);
		}

		public RccAccumDist RccAccumDist(ISeries<double> input, int signalPeriod, bool mostrarGuia)
		{
			if (cacheRccAccumDist != null)
				for (int idx = 0; idx < cacheRccAccumDist.Length; idx++)
					if (cacheRccAccumDist[idx] != null && cacheRccAccumDist[idx].SignalPeriod == signalPeriod && cacheRccAccumDist[idx].MostrarGuia == mostrarGuia && cacheRccAccumDist[idx].EqualsInput(input))
						return cacheRccAccumDist[idx];
			return CacheIndicator<RccAccumDist>(new RccAccumDist() { SignalPeriod = signalPeriod, MostrarGuia = mostrarGuia }, input, ref cacheRccAccumDist);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccAccumDist RccAccumDist(int signalPeriod, bool mostrarGuia)
		{
			return indicator.RccAccumDist(Input, signalPeriod, mostrarGuia);
		}

		public Indicators.RccAccumDist RccAccumDist(ISeries<double> input, int signalPeriod, bool mostrarGuia)
		{
			return indicator.RccAccumDist(input, signalPeriod, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccAccumDist RccAccumDist(int signalPeriod, bool mostrarGuia)
		{
			return indicator.RccAccumDist(Input, signalPeriod, mostrarGuia);
		}

		public Indicators.RccAccumDist RccAccumDist(ISeries<double> input, int signalPeriod, bool mostrarGuia)
		{
			return indicator.RccAccumDist(input, signalPeriod, mostrarGuia);
		}
	}
}
#endregion
