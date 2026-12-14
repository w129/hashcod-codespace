// RCC Ease of Movement para NinjaTrader 8.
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
	public class RccEaseOfMovement : Indicator
	{
		private Series<double> rawEmv;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Ease of Movement";
				Description = "Oscilador EMV de Arms que mide cuánta facilidad tiene el precio para moverse por unidad de volumen. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 14;
				AddPlot(Brushes.DarkCyan, "EMV");
				AddLine(Brushes.Gray, 0, "Cero");
			}
			else if (State == State.DataLoaded)
			{
				rawEmv = new Series<double>(this);
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar < 1) { rawEmv[0] = 0; return; }
			double dm = ((High[0] + Low[0]) * 0.5) - ((High[1] + Low[1]) * 0.5);
			double hl = Math.Max(TickSize, High[0] - Low[0]);
			double boxRatio = (Math.Max(1.0, Volume[0]) / 10000.0) / hl;
			rawEmv[0] = boxRatio > 1e-9 ? dm / boxRatio : 0.0;
			if (CurrentBar < Period + 1) return;
			Values[0][0] = SMA(rawEmv, Period)[0];
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo SMA", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccEaseOfMovement[] cacheRccEaseOfMovement;
		public RccEaseOfMovement RccEaseOfMovement(int period)
		{
			return RccEaseOfMovement(Input, period);
		}

		public RccEaseOfMovement RccEaseOfMovement(ISeries<double> input, int period)
		{
			if (cacheRccEaseOfMovement != null)
				for (int idx = 0; idx < cacheRccEaseOfMovement.Length; idx++)
					if (cacheRccEaseOfMovement[idx] != null && cacheRccEaseOfMovement[idx].Period == period && cacheRccEaseOfMovement[idx].EqualsInput(input))
						return cacheRccEaseOfMovement[idx];
			return CacheIndicator<RccEaseOfMovement>(new RccEaseOfMovement() { Period = period }, input, ref cacheRccEaseOfMovement);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccEaseOfMovement RccEaseOfMovement(int period)
		{
			return indicator.RccEaseOfMovement(Input, period);
		}

		public Indicators.RccEaseOfMovement RccEaseOfMovement(ISeries<double> input, int period)
		{
			return indicator.RccEaseOfMovement(input, period);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccEaseOfMovement RccEaseOfMovement(int period)
		{
			return indicator.RccEaseOfMovement(Input, period);
		}

		public Indicators.RccEaseOfMovement RccEaseOfMovement(ISeries<double> input, int period)
		{
			return indicator.RccEaseOfMovement(input, period);
		}
	}
}
#endregion
