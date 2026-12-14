// RCC Elder Ray Bull/Bear para NinjaTrader 8.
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
	public class RccElderRay : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Elder Ray Bull/Bear";
				Description = "Poder alcista (High - EMA) y bajista (Low - EMA) de Alexander Elder. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 13;
				AddPlot(new Stroke(Brushes.ForestGreen, 2), PlotStyle.Bar, "BullPower");
				AddPlot(new Stroke(Brushes.Crimson, 2), PlotStyle.Bar, "BearPower");
				AddLine(Brushes.Gray, 0, "Cero");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccElderRayGuia", "RCC Elder Ray Bull/Bear\nCampos: Periodo EMA=13\nEsperado: Poder alcista (High - EMA) y bajista (Low - EMA) de Alexander Elder.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			double e = EMA(Period)[0];
			Values[0][0] = High[0] - e;
			Values[1][0] = Low[0] - e;
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo EMA", Order = 1, GroupName = "Parametros")]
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
		private RccElderRay[] cacheRccElderRay;
		public RccElderRay RccElderRay(int period, bool mostrarGuia)
		{
			return RccElderRay(Input, period, mostrarGuia);
		}

		public RccElderRay RccElderRay(ISeries<double> input, int period, bool mostrarGuia)
		{
			if (cacheRccElderRay != null)
				for (int idx = 0; idx < cacheRccElderRay.Length; idx++)
					if (cacheRccElderRay[idx] != null && cacheRccElderRay[idx].Period == period && cacheRccElderRay[idx].MostrarGuia == mostrarGuia && cacheRccElderRay[idx].EqualsInput(input))
						return cacheRccElderRay[idx];
			return CacheIndicator<RccElderRay>(new RccElderRay() { Period = period, MostrarGuia = mostrarGuia }, input, ref cacheRccElderRay);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccElderRay RccElderRay(int period, bool mostrarGuia)
		{
			return indicator.RccElderRay(Input, period, mostrarGuia);
		}

		public Indicators.RccElderRay RccElderRay(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccElderRay(input, period, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccElderRay RccElderRay(int period, bool mostrarGuia)
		{
			return indicator.RccElderRay(Input, period, mostrarGuia);
		}

		public Indicators.RccElderRay RccElderRay(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccElderRay(input, period, mostrarGuia);
		}
	}
}
#endregion
