// RCC Delta Acumulado Sesión para NinjaTrader 8.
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
	public class RccCumDeltaProxy : Indicator
	{
		private double cumDelta;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Delta Acumulado Sesión";
				Description = "Acumula el delta estimado desde el inicio de cada sesión sin requerir feed Level 2. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, "CumDelta");
				AddLine(Brushes.Gray, 0, "Cero");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccCumDeltaProxyGuia", "RCC Delta Acumulado Sesión\nCampos: Sin parametros obligatorios (MostrarGuia=true)\nEsperado: Acumula el delta estimado desde el inicio de cada sesión sin requerir feed Level 2.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (Bars.IsFirstBarOfSession || CurrentBar == 0) cumDelta = 0.0;
			double rng = Math.Max(TickSize, High[0] - Low[0]);
			double clv = ((Close[0] - Low[0]) - (High[0] - Close[0])) / rng;
			cumDelta += Volume[0] * clv;
			Values[0][0] = cumDelta;
			PlotBrushes[0][0] = cumDelta >= 0 ? Brushes.ForestGreen : Brushes.Crimson;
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
		private RccCumDeltaProxy[] cacheRccCumDeltaProxy;
		public RccCumDeltaProxy RccCumDeltaProxy(bool mostrarGuia)
		{
			return RccCumDeltaProxy(Input, mostrarGuia);
		}

		public RccCumDeltaProxy RccCumDeltaProxy(ISeries<double> input, bool mostrarGuia)
		{
			if (cacheRccCumDeltaProxy != null)
				for (int idx = 0; idx < cacheRccCumDeltaProxy.Length; idx++)
					if (cacheRccCumDeltaProxy[idx] != null && cacheRccCumDeltaProxy[idx].MostrarGuia == mostrarGuia && cacheRccCumDeltaProxy[idx].EqualsInput(input))
						return cacheRccCumDeltaProxy[idx];
			return CacheIndicator<RccCumDeltaProxy>(new RccCumDeltaProxy() { MostrarGuia = mostrarGuia }, input, ref cacheRccCumDeltaProxy);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccCumDeltaProxy RccCumDeltaProxy(bool mostrarGuia)
		{
			return indicator.RccCumDeltaProxy(Input, mostrarGuia);
		}

		public Indicators.RccCumDeltaProxy RccCumDeltaProxy(ISeries<double> input, bool mostrarGuia)
		{
			return indicator.RccCumDeltaProxy(input, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccCumDeltaProxy RccCumDeltaProxy(bool mostrarGuia)
		{
			return indicator.RccCumDeltaProxy(Input, mostrarGuia);
		}

		public Indicators.RccCumDeltaProxy RccCumDeltaProxy(ISeries<double> input, bool mostrarGuia)
		{
			return indicator.RccCumDeltaProxy(input, mostrarGuia);
		}
	}
}
#endregion
