// RCC Oscilador de Volumen para NinjaTrader 8.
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
	public class RccVolumeOsc : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Oscilador de Volumen";
				Description = "Diferencia porcentual entre EMA rápida (5) y lenta (20) del volumen. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				FastPeriod = 5;
				SlowPeriod = 20;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, "VolOsc%");
				AddLine(Brushes.Gray, 0, "Cero");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccVolumeOscGuia", "RCC Oscilador de Volumen\nCampos: Rapida=5 | Lenta=20\nEsperado: Diferencia porcentual entre EMA rápida (5) y lenta (20) del volumen.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < SlowPeriod) return;
			double s = Math.Max(1.0, EMA(Volume, SlowPeriod)[0]);
			double v = ((EMA(Volume, FastPeriod)[0] - s) / s) * 100.0;
			Values[0][0] = v;
			PlotBrushes[0][0] = v >= 0 ? Brushes.ForestGreen : Brushes.Crimson;
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Rapida", Order = 1, GroupName = "Parametros")]
		public int FastPeriod { get; set; }
		[NinjaScriptProperty]
		[Range(5, int.MaxValue)]
		[Display(Name = "Lenta", Order = 2, GroupName = "Parametros")]
		public int SlowPeriod { get; set; }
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
		private RccVolumeOsc[] cacheRccVolumeOsc;
		public RccVolumeOsc RccVolumeOsc(int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return RccVolumeOsc(Input, fastPeriod, slowPeriod, mostrarGuia);
		}

		public RccVolumeOsc RccVolumeOsc(ISeries<double> input, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			if (cacheRccVolumeOsc != null)
				for (int idx = 0; idx < cacheRccVolumeOsc.Length; idx++)
					if (cacheRccVolumeOsc[idx] != null && cacheRccVolumeOsc[idx].FastPeriod == fastPeriod && cacheRccVolumeOsc[idx].SlowPeriod == slowPeriod && cacheRccVolumeOsc[idx].MostrarGuia == mostrarGuia && cacheRccVolumeOsc[idx].EqualsInput(input))
						return cacheRccVolumeOsc[idx];
			return CacheIndicator<RccVolumeOsc>(new RccVolumeOsc() { FastPeriod = fastPeriod, SlowPeriod = slowPeriod, MostrarGuia = mostrarGuia }, input, ref cacheRccVolumeOsc);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccVolumeOsc RccVolumeOsc(int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccVolumeOsc(Input, fastPeriod, slowPeriod, mostrarGuia);
		}

		public Indicators.RccVolumeOsc RccVolumeOsc(ISeries<double> input, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccVolumeOsc(input, fastPeriod, slowPeriod, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccVolumeOsc RccVolumeOsc(int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccVolumeOsc(Input, fastPeriod, slowPeriod, mostrarGuia);
		}

		public Indicators.RccVolumeOsc RccVolumeOsc(ISeries<double> input, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccVolumeOsc(input, fastPeriod, slowPeriod, mostrarGuia);
		}
	}
}
#endregion
