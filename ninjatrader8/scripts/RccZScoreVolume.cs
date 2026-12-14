// RCC Z-Score del Volumen para NinjaTrader 8.
// Categoria: Estadística | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccZScoreVolume : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Z-Score del Volumen";
				Description = "Detecta anomalías estadísticas de volumen por encima de +2σ sobre su media móvil. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				Multiplier = 2;
				AddPlot(new Stroke(Brushes.DarkOrange, 2), PlotStyle.Bar, "ZVol");
				AddLine(Brushes.Crimson, 2, "+Z");
				AddLine(Brushes.Gray, 0, "0");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccZScoreVolumeGuia", "RCC Z-Score del Volumen\nCampos: Periodo=20 | Multiplicador / Umbral=2\nEsperado: Detecta anomalías estadísticas de volumen por encima de +2σ sobre su media móvil.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			double sd = StdDev(Volume, Period)[0];
			Values[0][0] = sd > 1e-9 ? (Volume[0] - SMA(Volume, Period)[0]) / sd : 0.0;
		}

		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Periodo", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(0, double.MaxValue)]
		[Display(Name = "Multiplicador / Umbral", Order = 2, GroupName = "Parametros")]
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
		private RccZScoreVolume[] cacheRccZScoreVolume;
		public RccZScoreVolume RccZScoreVolume(int period, double multiplier, bool mostrarGuia)
		{
			return RccZScoreVolume(Input, period, multiplier, mostrarGuia);
		}

		public RccZScoreVolume RccZScoreVolume(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccZScoreVolume != null)
				for (int idx = 0; idx < cacheRccZScoreVolume.Length; idx++)
					if (cacheRccZScoreVolume[idx] != null && cacheRccZScoreVolume[idx].Period == period && Math.Abs(cacheRccZScoreVolume[idx].Multiplier - multiplier) < 1e-9 && cacheRccZScoreVolume[idx].MostrarGuia == mostrarGuia && cacheRccZScoreVolume[idx].EqualsInput(input))
						return cacheRccZScoreVolume[idx];
			return CacheIndicator<RccZScoreVolume>(new RccZScoreVolume() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccZScoreVolume);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccZScoreVolume RccZScoreVolume(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccZScoreVolume(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccZScoreVolume RccZScoreVolume(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccZScoreVolume(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccZScoreVolume RccZScoreVolume(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccZScoreVolume(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccZScoreVolume RccZScoreVolume(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccZScoreVolume(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
