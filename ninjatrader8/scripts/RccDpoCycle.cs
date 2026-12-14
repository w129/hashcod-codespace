// RCC DPO Ciclos para NinjaTrader 8.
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
	public class RccDpoCycle : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC DPO Ciclos";
				Description = "Detrended Price Oscillator que aísla los ciclos cortos removiendo la tendencia larga. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				AddPlot(Brushes.RoyalBlue, "DPO");
				AddLine(Brushes.Gray, 0, "Cero");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccDpoCycleGuia", "RCC DPO Ciclos\nCampos: Periodo DPO=20\nEsperado: Detrended Price Oscillator que aísla los ciclos cortos removiendo la tendencia larga.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			int shift = (Period / 2) + 1;
			if (CurrentBar < Period + shift) return;
			Values[0][0] = Close[0] - SMA(Period)[shift];
		}

		[NinjaScriptProperty]
		[Range(4, int.MaxValue)]
		[Display(Name = "Periodo DPO", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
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
		private RccDpoCycle[] cacheRccDpoCycle;
		public RccDpoCycle RccDpoCycle(int period, bool mostrarGuia)
		{
			return RccDpoCycle(Input, period, mostrarGuia);
		}

		public RccDpoCycle RccDpoCycle(ISeries<double> input, int period, bool mostrarGuia)
		{
			if (cacheRccDpoCycle != null)
				for (int idx = 0; idx < cacheRccDpoCycle.Length; idx++)
					if (cacheRccDpoCycle[idx] != null && cacheRccDpoCycle[idx].Period == period && cacheRccDpoCycle[idx].MostrarGuia == mostrarGuia && cacheRccDpoCycle[idx].EqualsInput(input))
						return cacheRccDpoCycle[idx];
			return CacheIndicator<RccDpoCycle>(new RccDpoCycle() { Period = period, MostrarGuia = mostrarGuia }, input, ref cacheRccDpoCycle);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccDpoCycle RccDpoCycle(int period, bool mostrarGuia)
		{
			return indicator.RccDpoCycle(Input, period, mostrarGuia);
		}

		public Indicators.RccDpoCycle RccDpoCycle(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccDpoCycle(input, period, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccDpoCycle RccDpoCycle(int period, bool mostrarGuia)
		{
			return indicator.RccDpoCycle(Input, period, mostrarGuia);
		}

		public Indicators.RccDpoCycle RccDpoCycle(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccDpoCycle(input, period, mostrarGuia);
		}
	}
}
#endregion
