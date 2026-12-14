// RCC Equilibrio 50% Intradía para NinjaTrader 8.
// Categoria: Estructura | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccNyMidpoint : Indicator
	{
		private double sHigh;
		private double sLow;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Equilibrio 50% Intradía";
				Description = "Línea dinámica en el 50% exacto entre el máximo y mínimo de la sesión actual. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				AddPlot(new Stroke(Brushes.Gold, 2), PlotStyle.Line, "Mid50");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccNyMidpointGuia", "RCC Equilibrio 50% Intradía\nCampos: Sin parametros obligatorios (MostrarGuia=true)\nEsperado: Línea dinámica en el 50% exacto entre el máximo y mínimo de la sesión actual.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (Bars.IsFirstBarOfSession || CurrentBar == 0) { sHigh = High[0]; sLow = Low[0]; }
			else { if (High[0] > sHigh) sHigh = High[0]; if (Low[0] < sLow) sLow = Low[0]; }
			Values[0][0] = (sHigh + sLow) * 0.5;
		}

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
		private RccNyMidpoint[] cacheRccNyMidpoint;
		public RccNyMidpoint RccNyMidpoint(bool mostrarGuia)
		{
			return RccNyMidpoint(Input, mostrarGuia);
		}

		public RccNyMidpoint RccNyMidpoint(ISeries<double> input, bool mostrarGuia)
		{
			if (cacheRccNyMidpoint != null)
				for (int idx = 0; idx < cacheRccNyMidpoint.Length; idx++)
					if (cacheRccNyMidpoint[idx] != null && cacheRccNyMidpoint[idx].MostrarGuia == mostrarGuia && cacheRccNyMidpoint[idx].EqualsInput(input))
						return cacheRccNyMidpoint[idx];
			return CacheIndicator<RccNyMidpoint>(new RccNyMidpoint() { MostrarGuia = mostrarGuia }, input, ref cacheRccNyMidpoint);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccNyMidpoint RccNyMidpoint(bool mostrarGuia)
		{
			return indicator.RccNyMidpoint(Input, mostrarGuia);
		}

		public Indicators.RccNyMidpoint RccNyMidpoint(ISeries<double> input, bool mostrarGuia)
		{
			return indicator.RccNyMidpoint(input, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccNyMidpoint RccNyMidpoint(bool mostrarGuia)
		{
			return indicator.RccNyMidpoint(Input, mostrarGuia);
		}

		public Indicators.RccNyMidpoint RccNyMidpoint(ISeries<double> input, bool mostrarGuia)
		{
			return indicator.RccNyMidpoint(input, mostrarGuia);
		}
	}
}
#endregion
