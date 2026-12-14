// RCC Volumen Relativo (RVOL) para NinjaTrader 8.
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
	public class RccRelativeVolume : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Volumen Relativo (RVOL)";
				Description = "Divide el volumen de la barra actual entre la media de 20 barras con línea de pico en 2.0x. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				SpikeMult = 2;
				AddPlot(new Stroke(Brushes.SteelBlue, 2), PlotStyle.Bar, "RVOL");
				AddLine(Brushes.Gray, 1.0, "Promedio");
				AddLine(Brushes.DarkOrange, 2, "Pico");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccRelativeVolumeGuia", "RCC Volumen Relativo (RVOL)\nCampos: Periodo volumen=20 | Multiplicador pico=2\nEsperado: Divide el volumen de la barra actual entre la media de 20 barras con línea de pico en 2.0x.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			double avg = Math.Max(1.0, SMA(Volume, Period)[0]);
			double rv = Volume[0] / avg;
			Values[0][0] = rv;
			PlotBrushes[0][0] = rv >= SpikeMult ? Brushes.DarkOrange : (Close[0] >= Open[0] ? Brushes.ForestGreen : Brushes.Crimson);
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo volumen", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(1.1, double.MaxValue)]
		[Display(Name = "Multiplicador pico", Order = 2, GroupName = "Parametros")]
		public double SpikeMult { get; set; }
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
		private RccRelativeVolume[] cacheRccRelativeVolume;
		public RccRelativeVolume RccRelativeVolume(int period, double spikeMult, bool mostrarGuia)
		{
			return RccRelativeVolume(Input, period, spikeMult, mostrarGuia);
		}

		public RccRelativeVolume RccRelativeVolume(ISeries<double> input, int period, double spikeMult, bool mostrarGuia)
		{
			if (cacheRccRelativeVolume != null)
				for (int idx = 0; idx < cacheRccRelativeVolume.Length; idx++)
					if (cacheRccRelativeVolume[idx] != null && cacheRccRelativeVolume[idx].Period == period && Math.Abs(cacheRccRelativeVolume[idx].SpikeMult - spikeMult) < 1e-9 && cacheRccRelativeVolume[idx].MostrarGuia == mostrarGuia && cacheRccRelativeVolume[idx].EqualsInput(input))
						return cacheRccRelativeVolume[idx];
			return CacheIndicator<RccRelativeVolume>(new RccRelativeVolume() { Period = period, SpikeMult = spikeMult, MostrarGuia = mostrarGuia }, input, ref cacheRccRelativeVolume);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccRelativeVolume RccRelativeVolume(int period, double spikeMult, bool mostrarGuia)
		{
			return indicator.RccRelativeVolume(Input, period, spikeMult, mostrarGuia);
		}

		public Indicators.RccRelativeVolume RccRelativeVolume(ISeries<double> input, int period, double spikeMult, bool mostrarGuia)
		{
			return indicator.RccRelativeVolume(input, period, spikeMult, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccRelativeVolume RccRelativeVolume(int period, double spikeMult, bool mostrarGuia)
		{
			return indicator.RccRelativeVolume(Input, period, spikeMult, mostrarGuia);
		}

		public Indicators.RccRelativeVolume RccRelativeVolume(ISeries<double> input, int period, double spikeMult, bool mostrarGuia)
		{
			return indicator.RccRelativeVolume(input, period, spikeMult, mostrarGuia);
		}
	}
}
#endregion
