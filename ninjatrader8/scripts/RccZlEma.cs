// RCC Zero-Lag EMA para NinjaTrader 8.
// Categoria: Tendencia | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccZlEma : Indicator
	{
		private Series<double> zlemaSrc;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Zero-Lag EMA";
				Description = "Media exponencial con compensación de retardo mediante proyección de momentum. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				AddPlot(new Stroke(Brushes.DarkCyan, 2), PlotStyle.Line, "ZLEMA");
				MostrarGuia = true;
			}
			else if (State == State.DataLoaded)
			{
				zlemaSrc = new Series<double>(this);
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccZlEmaGuia", "RCC Zero-Lag EMA\nCampos: Periodo ZLEMA=20\nEsperado: Media exponencial con compensación de retardo mediante proyección de momentum.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			int lag = Math.Max(1, (Period - 1) / 2);
			if (CurrentBar < lag) { zlemaSrc[0] = Close[0]; return; }
			zlemaSrc[0] = Close[0] + (Close[0] - Close[lag]);
			Values[0][0] = EMA(zlemaSrc, Period)[0];
		}

		[NinjaScriptProperty]
		[Range(3, int.MaxValue)]
		[Display(Name = "Periodo ZLEMA", Order = 1, GroupName = "Parametros")]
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
		private RccZlEma[] cacheRccZlEma;
		public RccZlEma RccZlEma(int period, bool mostrarGuia)
		{
			return RccZlEma(Input, period, mostrarGuia);
		}

		public RccZlEma RccZlEma(ISeries<double> input, int period, bool mostrarGuia)
		{
			if (cacheRccZlEma != null)
				for (int idx = 0; idx < cacheRccZlEma.Length; idx++)
					if (cacheRccZlEma[idx] != null && cacheRccZlEma[idx].Period == period && cacheRccZlEma[idx].MostrarGuia == mostrarGuia && cacheRccZlEma[idx].EqualsInput(input))
						return cacheRccZlEma[idx];
			return CacheIndicator<RccZlEma>(new RccZlEma() { Period = period, MostrarGuia = mostrarGuia }, input, ref cacheRccZlEma);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccZlEma RccZlEma(int period, bool mostrarGuia)
		{
			return indicator.RccZlEma(Input, period, mostrarGuia);
		}

		public Indicators.RccZlEma RccZlEma(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccZlEma(input, period, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccZlEma RccZlEma(int period, bool mostrarGuia)
		{
			return indicator.RccZlEma(Input, period, mostrarGuia);
		}

		public Indicators.RccZlEma RccZlEma(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccZlEma(input, period, mostrarGuia);
		}
	}
}
#endregion
