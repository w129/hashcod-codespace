// RCC Ratio Volumen Alcista/Bajista para NinjaTrader 8.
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
	public class RccVolumeRatio : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Ratio Volumen Alcista/Bajista";
				Description = "Proporción móvil de volumen en velas alcistas frente a velas bajistas. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 14;
				AddPlot(new Stroke(Brushes.ForestGreen, 2), PlotStyle.Line, "UpVol%");
				AddLine(Brushes.Gray, 50, "Equilibrio");
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar < Period) return;
			double up = 0.0, tot = 0.0;
			for (int i = 0; i < Period; i++) { tot += Volume[i]; if (Close[i] >= Open[i]) up += Volume[i]; }
			Values[0][0] = tot > 0 ? (up / tot) * 100.0 : 50.0;
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccVolumeRatio[] cacheRccVolumeRatio;
		public RccVolumeRatio RccVolumeRatio(int period)
		{
			return RccVolumeRatio(Input, period);
		}

		public RccVolumeRatio RccVolumeRatio(ISeries<double> input, int period)
		{
			if (cacheRccVolumeRatio != null)
				for (int idx = 0; idx < cacheRccVolumeRatio.Length; idx++)
					if (cacheRccVolumeRatio[idx] != null && cacheRccVolumeRatio[idx].Period == period && cacheRccVolumeRatio[idx].EqualsInput(input))
						return cacheRccVolumeRatio[idx];
			return CacheIndicator<RccVolumeRatio>(new RccVolumeRatio() { Period = period }, input, ref cacheRccVolumeRatio);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccVolumeRatio RccVolumeRatio(int period)
		{
			return indicator.RccVolumeRatio(Input, period);
		}

		public Indicators.RccVolumeRatio RccVolumeRatio(ISeries<double> input, int period)
		{
			return indicator.RccVolumeRatio(input, period);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccVolumeRatio RccVolumeRatio(int period)
		{
			return indicator.RccVolumeRatio(Input, period);
		}

		public Indicators.RccVolumeRatio RccVolumeRatio(ISeries<double> input, int period)
		{
			return indicator.RccVolumeRatio(input, period);
		}
	}
}
#endregion
