// RCC Volumen de Clímax para NinjaTrader 8.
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
	public class RccClimaxVolume : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Volumen de Clímax";
				Description = "Marca barras de rango amplio y volumen extremo que suelen señalar agotamiento. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				VolMult = 2.5;
				RangeMult = 1.8;
				AddPlot(new Stroke(Brushes.Crimson, 3), PlotStyle.TriangleDown, "Climax");
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar < Period) return;
			double avgV = Math.Max(1.0, SMA(Volume, Period)[0]);
			double atr = Math.Max(TickSize, ATR(Period)[0]);
			if (Volume[0] >= avgV * VolMult && (High[0] - Low[0]) >= atr * RangeMult)
				Values[0][0] = Close[0] >= Open[0] ? High[0] + TickSize * 4 : Low[0] - TickSize * 4;
		}

		[NinjaScriptProperty]
		[Range(3, int.MaxValue)]
		[Display(Name = "Periodo", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(1.2, double.MaxValue)]
		[Display(Name = "Mult volumen", Order = 2, GroupName = "Parametros")]
		public double VolMult { get; set; }
		[NinjaScriptProperty]
		[Range(1.0, double.MaxValue)]
		[Display(Name = "Mult rango ATR", Order = 3, GroupName = "Parametros")]
		public double RangeMult { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccClimaxVolume[] cacheRccClimaxVolume;
		public RccClimaxVolume RccClimaxVolume(int period, double volMult, double rangeMult)
		{
			return RccClimaxVolume(Input, period, volMult, rangeMult);
		}

		public RccClimaxVolume RccClimaxVolume(ISeries<double> input, int period, double volMult, double rangeMult)
		{
			if (cacheRccClimaxVolume != null)
				for (int idx = 0; idx < cacheRccClimaxVolume.Length; idx++)
					if (cacheRccClimaxVolume[idx] != null && cacheRccClimaxVolume[idx].Period == period && Math.Abs(cacheRccClimaxVolume[idx].VolMult - volMult) < 1e-9 && Math.Abs(cacheRccClimaxVolume[idx].RangeMult - rangeMult) < 1e-9 && cacheRccClimaxVolume[idx].EqualsInput(input))
						return cacheRccClimaxVolume[idx];
			return CacheIndicator<RccClimaxVolume>(new RccClimaxVolume() { Period = period, VolMult = volMult, RangeMult = rangeMult }, input, ref cacheRccClimaxVolume);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccClimaxVolume RccClimaxVolume(int period, double volMult, double rangeMult)
		{
			return indicator.RccClimaxVolume(Input, period, volMult, rangeMult);
		}

		public Indicators.RccClimaxVolume RccClimaxVolume(ISeries<double> input, int period, double volMult, double rangeMult)
		{
			return indicator.RccClimaxVolume(input, period, volMult, rangeMult);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccClimaxVolume RccClimaxVolume(int period, double volMult, double rangeMult)
		{
			return indicator.RccClimaxVolume(Input, period, volMult, rangeMult);
		}

		public Indicators.RccClimaxVolume RccClimaxVolume(ISeries<double> input, int period, double volMult, double rangeMult)
		{
			return indicator.RccClimaxVolume(input, period, volMult, rangeMult);
		}
	}
}
#endregion
