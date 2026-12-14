// RCC ROC Impulso % para NinjaTrader 8.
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
	public class RccRocImpulse : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC ROC Impulso %";
				Description = "Tasa de cambio porcentual (Rate of Change) con línea cero para medir aceleración. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 12;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, "ROC%");
				AddLine(Brushes.Gray, 0, "Cero");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccRocImpulseGuia", "RCC ROC Impulso %\nCampos: Periodo ROC=12\nEsperado: Tasa de cambio porcentual (Rate of Change) con línea cero para medir aceleración.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			double r = ROC(Period)[0];
			Values[0][0] = r;
			PlotBrushes[0][0] = r >= 0 ? Brushes.ForestGreen : Brushes.Crimson;
		}

		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Periodo ROC", Order = 1, GroupName = "Parametros")]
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
		private RccRocImpulse[] cacheRccRocImpulse;
		public RccRocImpulse RccRocImpulse(int period, bool mostrarGuia)
		{
			return RccRocImpulse(Input, period, mostrarGuia);
		}

		public RccRocImpulse RccRocImpulse(ISeries<double> input, int period, bool mostrarGuia)
		{
			if (cacheRccRocImpulse != null)
				for (int idx = 0; idx < cacheRccRocImpulse.Length; idx++)
					if (cacheRccRocImpulse[idx] != null && cacheRccRocImpulse[idx].Period == period && cacheRccRocImpulse[idx].MostrarGuia == mostrarGuia && cacheRccRocImpulse[idx].EqualsInput(input))
						return cacheRccRocImpulse[idx];
			return CacheIndicator<RccRocImpulse>(new RccRocImpulse() { Period = period, MostrarGuia = mostrarGuia }, input, ref cacheRccRocImpulse);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccRocImpulse RccRocImpulse(int period, bool mostrarGuia)
		{
			return indicator.RccRocImpulse(Input, period, mostrarGuia);
		}

		public Indicators.RccRocImpulse RccRocImpulse(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccRocImpulse(input, period, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccRocImpulse RccRocImpulse(int period, bool mostrarGuia)
		{
			return indicator.RccRocImpulse(Input, period, mostrarGuia);
		}

		public Indicators.RccRocImpulse RccRocImpulse(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccRocImpulse(input, period, mostrarGuia);
		}
	}
}
#endregion
