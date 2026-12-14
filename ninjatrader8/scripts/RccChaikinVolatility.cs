// RCC Volatilidad Chaikin para NinjaTrader 8.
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
	public class RccChaikinVolatility : Indicator
	{
		private Series<double> hlRange;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Volatilidad Chaikin";
				Description = "Tasa de cambio del rango High-Low suavizado por EMA para detectar techos y suelos. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				EmaPeriod = 10;
				RocPeriod = 10;
				AddPlot(Brushes.RoyalBlue, "ChaikinVol");
				AddLine(Brushes.Gray, 0, "Cero");
			}
			else if (State == State.DataLoaded)
			{
				hlRange = new Series<double>(this);
			}
		}

		protected override void OnBarUpdate()
		{
			hlRange[0] = High[0] - Low[0];
			if (CurrentBar < EmaPeriod + RocPeriod + 1) return;
			double now = EMA(hlRange, EmaPeriod)[0];
			double past = EMA(hlRange, EmaPeriod)[RocPeriod];
			Values[0][0] = past > 1e-9 ? ((now - past) / past) * 100.0 : 0.0;
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "EMA rango", Order = 1, GroupName = "Parametros")]
		public int EmaPeriod { get; set; }
		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Ventana ROC", Order = 2, GroupName = "Parametros")]
		public int RocPeriod { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccChaikinVolatility[] cacheRccChaikinVolatility;
		public RccChaikinVolatility RccChaikinVolatility(int emaPeriod, int rocPeriod)
		{
			return RccChaikinVolatility(Input, emaPeriod, rocPeriod);
		}

		public RccChaikinVolatility RccChaikinVolatility(ISeries<double> input, int emaPeriod, int rocPeriod)
		{
			if (cacheRccChaikinVolatility != null)
				for (int idx = 0; idx < cacheRccChaikinVolatility.Length; idx++)
					if (cacheRccChaikinVolatility[idx] != null && cacheRccChaikinVolatility[idx].EmaPeriod == emaPeriod && cacheRccChaikinVolatility[idx].RocPeriod == rocPeriod && cacheRccChaikinVolatility[idx].EqualsInput(input))
						return cacheRccChaikinVolatility[idx];
			return CacheIndicator<RccChaikinVolatility>(new RccChaikinVolatility() { EmaPeriod = emaPeriod, RocPeriod = rocPeriod }, input, ref cacheRccChaikinVolatility);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccChaikinVolatility RccChaikinVolatility(int emaPeriod, int rocPeriod)
		{
			return indicator.RccChaikinVolatility(Input, emaPeriod, rocPeriod);
		}

		public Indicators.RccChaikinVolatility RccChaikinVolatility(ISeries<double> input, int emaPeriod, int rocPeriod)
		{
			return indicator.RccChaikinVolatility(input, emaPeriod, rocPeriod);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccChaikinVolatility RccChaikinVolatility(int emaPeriod, int rocPeriod)
		{
			return indicator.RccChaikinVolatility(Input, emaPeriod, rocPeriod);
		}

		public Indicators.RccChaikinVolatility RccChaikinVolatility(ISeries<double> input, int emaPeriod, int rocPeriod)
		{
			return indicator.RccChaikinVolatility(input, emaPeriod, rocPeriod);
		}
	}
}
#endregion
