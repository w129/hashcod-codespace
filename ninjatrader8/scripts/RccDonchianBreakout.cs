// RCC Canal Donchian 20 para NinjaTrader 8.
// Categoria: Volatilidad | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccDonchianBreakout : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Canal Donchian 20";
				Description = "Máximo, mínimo y punto medio de las últimas 20 barras para rupturas clásicas. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				AddPlot(Brushes.ForestGreen, "Upper");
				AddPlot(Brushes.Gray, "Mid");
				AddPlot(Brushes.Crimson, "Lower");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccDonchianBreakoutGuia", "RCC Canal Donchian 20\nCampos: Periodo Donchian=20\nEsperado: Máximo, mínimo y punto medio de las últimas 20 barras para rupturas clásicas.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			double hi = MAX(High, Period)[0];
			double lo = MIN(Low, Period)[0];
			Values[0][0] = hi;
			Values[1][0] = (hi + lo) * 0.5;
			Values[2][0] = lo;
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo Donchian", Order = 1, GroupName = "Parametros")]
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
		private RccDonchianBreakout[] cacheRccDonchianBreakout;
		public RccDonchianBreakout RccDonchianBreakout(int period, bool mostrarGuia)
		{
			return RccDonchianBreakout(Input, period, mostrarGuia);
		}

		public RccDonchianBreakout RccDonchianBreakout(ISeries<double> input, int period, bool mostrarGuia)
		{
			if (cacheRccDonchianBreakout != null)
				for (int idx = 0; idx < cacheRccDonchianBreakout.Length; idx++)
					if (cacheRccDonchianBreakout[idx] != null && cacheRccDonchianBreakout[idx].Period == period && cacheRccDonchianBreakout[idx].MostrarGuia == mostrarGuia && cacheRccDonchianBreakout[idx].EqualsInput(input))
						return cacheRccDonchianBreakout[idx];
			return CacheIndicator<RccDonchianBreakout>(new RccDonchianBreakout() { Period = period, MostrarGuia = mostrarGuia }, input, ref cacheRccDonchianBreakout);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccDonchianBreakout RccDonchianBreakout(int period, bool mostrarGuia)
		{
			return indicator.RccDonchianBreakout(Input, period, mostrarGuia);
		}

		public Indicators.RccDonchianBreakout RccDonchianBreakout(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccDonchianBreakout(input, period, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccDonchianBreakout RccDonchianBreakout(int period, bool mostrarGuia)
		{
			return indicator.RccDonchianBreakout(Input, period, mostrarGuia);
		}

		public Indicators.RccDonchianBreakout RccDonchianBreakout(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccDonchianBreakout(input, period, mostrarGuia);
		}
	}
}
#endregion
