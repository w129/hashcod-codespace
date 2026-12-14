// RCC Bandas Desviación Std para NinjaTrader 8.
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
	public class RccStdDevChannel : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Bandas Desviación Std";
				Description = "SMA 20 con bandas dinámicas de desviación estándar a ±2σ. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				Multiplier = 2;
				AddPlot(new Stroke(Brushes.Gold, 2), PlotStyle.Line, "SMA");
				AddPlot(Brushes.DarkOrange, "Upper");
				AddPlot(Brushes.DarkOrange, "Lower");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccStdDevChannelGuia", "RCC Bandas Desviación Std\nCampos: Periodo=20 | Sigma=2\nEsperado: SMA 20 con bandas dinámicas de desviación estándar a ±2σ.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			double m = SMA(Period)[0];
			double sd = StdDev(Period)[0] * Multiplier;
			Values[0][0] = m;
			Values[1][0] = m + sd;
			Values[2][0] = m - sd;
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(0.5, double.MaxValue)]
		[Display(Name = "Sigma", Order = 2, GroupName = "Parametros")]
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
		private RccStdDevChannel[] cacheRccStdDevChannel;
		public RccStdDevChannel RccStdDevChannel(int period, double multiplier, bool mostrarGuia)
		{
			return RccStdDevChannel(Input, period, multiplier, mostrarGuia);
		}

		public RccStdDevChannel RccStdDevChannel(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccStdDevChannel != null)
				for (int idx = 0; idx < cacheRccStdDevChannel.Length; idx++)
					if (cacheRccStdDevChannel[idx] != null && cacheRccStdDevChannel[idx].Period == period && Math.Abs(cacheRccStdDevChannel[idx].Multiplier - multiplier) < 1e-9 && cacheRccStdDevChannel[idx].MostrarGuia == mostrarGuia && cacheRccStdDevChannel[idx].EqualsInput(input))
						return cacheRccStdDevChannel[idx];
			return CacheIndicator<RccStdDevChannel>(new RccStdDevChannel() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccStdDevChannel);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccStdDevChannel RccStdDevChannel(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccStdDevChannel(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccStdDevChannel RccStdDevChannel(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccStdDevChannel(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccStdDevChannel RccStdDevChannel(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccStdDevChannel(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccStdDevChannel RccStdDevChannel(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccStdDevChannel(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
