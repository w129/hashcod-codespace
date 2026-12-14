// RCC Canal Regresión Lineal para NinjaTrader 8.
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
	public class RccLinRegChannel : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Canal Regresión Lineal";
				Description = "Línea de regresión lineal con canales superior e inferior a ±2 desviaciones estándar. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 25;
				Multiplier = 2;
				AddPlot(new Stroke(Brushes.Gold, 2), PlotStyle.Line, "LinReg");
				AddPlot(Brushes.SteelBlue, "Upper");
				AddPlot(Brushes.SteelBlue, "Lower");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccLinRegChannelGuia", "RCC Canal Regresión Lineal\nCampos: Periodo regresion=25 | Desviaciones=2\nEsperado: Línea de regresión lineal con canales superior e inferior a ±2 desviaciones estándar.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			double mid = LinReg(Period)[0];
			double sd = StdDev(Period)[0];
			Values[0][0] = mid;
			Values[1][0] = mid + sd * Multiplier;
			Values[2][0] = mid - sd * Multiplier;
		}

		[NinjaScriptProperty]
		[Range(5, int.MaxValue)]
		[Display(Name = "Periodo regresion", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(0.5, double.MaxValue)]
		[Display(Name = "Desviaciones", Order = 2, GroupName = "Parametros")]
		public double Multiplier { get; set; }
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
		private RccLinRegChannel[] cacheRccLinRegChannel;
		public RccLinRegChannel RccLinRegChannel(int period, double multiplier, bool mostrarGuia)
		{
			return RccLinRegChannel(Input, period, multiplier, mostrarGuia);
		}

		public RccLinRegChannel RccLinRegChannel(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccLinRegChannel != null)
				for (int idx = 0; idx < cacheRccLinRegChannel.Length; idx++)
					if (cacheRccLinRegChannel[idx] != null && cacheRccLinRegChannel[idx].Period == period && Math.Abs(cacheRccLinRegChannel[idx].Multiplier - multiplier) < 1e-9 && cacheRccLinRegChannel[idx].MostrarGuia == mostrarGuia && cacheRccLinRegChannel[idx].EqualsInput(input))
						return cacheRccLinRegChannel[idx];
			return CacheIndicator<RccLinRegChannel>(new RccLinRegChannel() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccLinRegChannel);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccLinRegChannel RccLinRegChannel(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccLinRegChannel(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccLinRegChannel RccLinRegChannel(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccLinRegChannel(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccLinRegChannel RccLinRegChannel(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccLinRegChannel(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccLinRegChannel RccLinRegChannel(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccLinRegChannel(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
