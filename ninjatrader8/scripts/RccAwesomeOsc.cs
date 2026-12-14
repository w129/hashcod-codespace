// RCC Awesome Oscillator para NinjaTrader 8.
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
	public class RccAwesomeOsc : Indicator
	{
		private Series<double> mp;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Awesome Oscillator";
				Description = "Diferencia entre SMA 5 y SMA 34 del precio medio (HL/2) al estilo Bill Williams. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				FastPeriod = 5;
				SlowPeriod = 34;
				AddPlot(new Stroke(Brushes.ForestGreen, 2), PlotStyle.Bar, "AO");
				AddLine(Brushes.Gray, 0, "Cero");
				MostrarGuia = true;
			}
			else if (State == State.DataLoaded)
			{
				mp = new Series<double>(this);
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccAwesomeOscGuia", "RCC Awesome Oscillator\nCampos: Rapida=5 | Lenta=34\nEsperado: Diferencia entre SMA 5 y SMA 34 del precio medio (HL/2) al estilo Bill Williams.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			mp[0] = (High[0] + Low[0]) * 0.5;
			if (CurrentBar < SlowPeriod + 1) return;
			double ao = SMA(mp, FastPeriod)[0] - SMA(mp, SlowPeriod)[0];
			Values[0][0] = ao;
			PlotBrushes[0][0] = (CurrentBar > SlowPeriod + 1 && ao >= Values[0][1]) ? Brushes.ForestGreen : Brushes.Crimson;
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
		private RccAwesomeOsc[] cacheRccAwesomeOsc;
		public RccAwesomeOsc RccAwesomeOsc(int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return RccAwesomeOsc(Input, fastPeriod, slowPeriod, mostrarGuia);
		}

		public RccAwesomeOsc RccAwesomeOsc(ISeries<double> input, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			if (cacheRccAwesomeOsc != null)
				for (int idx = 0; idx < cacheRccAwesomeOsc.Length; idx++)
					if (cacheRccAwesomeOsc[idx] != null && cacheRccAwesomeOsc[idx].FastPeriod == fastPeriod && cacheRccAwesomeOsc[idx].SlowPeriod == slowPeriod && cacheRccAwesomeOsc[idx].MostrarGuia == mostrarGuia && cacheRccAwesomeOsc[idx].EqualsInput(input))
						return cacheRccAwesomeOsc[idx];
			return CacheIndicator<RccAwesomeOsc>(new RccAwesomeOsc() { FastPeriod = fastPeriod, SlowPeriod = slowPeriod, MostrarGuia = mostrarGuia }, input, ref cacheRccAwesomeOsc);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccAwesomeOsc RccAwesomeOsc(int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccAwesomeOsc(Input, fastPeriod, slowPeriod, mostrarGuia);
		}

		public Indicators.RccAwesomeOsc RccAwesomeOsc(ISeries<double> input, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccAwesomeOsc(input, fastPeriod, slowPeriod, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccAwesomeOsc RccAwesomeOsc(int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccAwesomeOsc(Input, fastPeriod, slowPeriod, mostrarGuia);
		}

		public Indicators.RccAwesomeOsc RccAwesomeOsc(ISeries<double> input, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccAwesomeOsc(input, fastPeriod, slowPeriod, mostrarGuia);
		}
	}
}
#endregion
