// RCC Sizing por Volatilidad para NinjaTrader 8.
// Categoria: Riesgo | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccVolatilityTarget : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Sizing por Volatilidad";
				Description = "Ajusta la cantidad sugerida de contratos para mantener constante el riesgo en dólares con ATR. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				ParamA = 250;
				ParamB = 14;
				ParamC = 1.5;
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar < (int)Math.Max(2, ParamB)) return;
			double atrPts = ATR((int)Math.Max(2, ParamB))[0] * Math.Max(0.25, ParamC);
			double risk1 = Math.Max(1e-6, atrPts * Instrument.MasterInstrument.PointValue);
			int cts = (int)Math.Floor(ParamA / risk1);
			string txt = string.Format(CultureInfo.InvariantCulture, "Sizing Vol: {0} cts | ATR stop {1:0.00} pts (${2:0.00})", cts, atrPts, risk1);
			Draw.TextFixed(this, "RccVolatilityTarget", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);
		}

		[NinjaScriptProperty]
		[Range(0.01, double.MaxValue)]
		[Display(Name = "Parametro principal", Order = 1, GroupName = "Parametros")]
		public double ParamA { get; set; }
		[NinjaScriptProperty]
		[Range(0, double.MaxValue)]
		[Display(Name = "Parametro secundario", Order = 2, GroupName = "Parametros")]
		public double ParamB { get; set; }
		[NinjaScriptProperty]
		[Range(0, double.MaxValue)]
		[Display(Name = "Parametro auxiliar", Order = 3, GroupName = "Parametros")]
		public double ParamC { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccVolatilityTarget[] cacheRccVolatilityTarget;
		public RccVolatilityTarget RccVolatilityTarget(double paramA, double paramB, double paramC)
		{
			return RccVolatilityTarget(Input, paramA, paramB, paramC);
		}

		public RccVolatilityTarget RccVolatilityTarget(ISeries<double> input, double paramA, double paramB, double paramC)
		{
			if (cacheRccVolatilityTarget != null)
				for (int idx = 0; idx < cacheRccVolatilityTarget.Length; idx++)
					if (cacheRccVolatilityTarget[idx] != null && Math.Abs(cacheRccVolatilityTarget[idx].ParamA - paramA) < 1e-9 && Math.Abs(cacheRccVolatilityTarget[idx].ParamB - paramB) < 1e-9 && Math.Abs(cacheRccVolatilityTarget[idx].ParamC - paramC) < 1e-9 && cacheRccVolatilityTarget[idx].EqualsInput(input))
						return cacheRccVolatilityTarget[idx];
			return CacheIndicator<RccVolatilityTarget>(new RccVolatilityTarget() { ParamA = paramA, ParamB = paramB, ParamC = paramC }, input, ref cacheRccVolatilityTarget);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccVolatilityTarget RccVolatilityTarget(double paramA, double paramB, double paramC)
		{
			return indicator.RccVolatilityTarget(Input, paramA, paramB, paramC);
		}

		public Indicators.RccVolatilityTarget RccVolatilityTarget(ISeries<double> input, double paramA, double paramB, double paramC)
		{
			return indicator.RccVolatilityTarget(input, paramA, paramB, paramC);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccVolatilityTarget RccVolatilityTarget(double paramA, double paramB, double paramC)
		{
			return indicator.RccVolatilityTarget(Input, paramA, paramB, paramC);
		}

		public Indicators.RccVolatilityTarget RccVolatilityTarget(ISeries<double> input, double paramA, double paramB, double paramC)
		{
			return indicator.RccVolatilityTarget(input, paramA, paramB, paramC);
		}
	}
}
#endregion
