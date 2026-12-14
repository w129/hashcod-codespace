// RCC Presupuesto Riesgo Sesión para NinjaTrader 8.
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
	public class RccSessionRiskCap : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Presupuesto Riesgo Sesión";
				Description = "Divide tu límite diario en cupos por operación (ej. 3 balas de riesgo controlado). No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				ParamA = 450;
				ParamB = 3;
				ParamC = 20;
			}
		}

		protected override void OnBarUpdate()
		{
			int bullets = Math.Max(1, (int)Math.Round(ParamB));
			double perTrade = ParamA / bullets;
			double risk1 = Math.Max(1e-6, ParamC * Instrument.MasterInstrument.PointValue);
			int cts = (int)Math.Floor(perTrade / risk1);
			string txt = string.Format(CultureInfo.InvariantCulture, "{0} balas de ${1:0} | {2} cts con stop {3:0} pts", bullets, perTrade, cts, ParamC);
			Draw.TextFixed(this, "RccSessionRiskCap", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);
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
		private RccSessionRiskCap[] cacheRccSessionRiskCap;
		public RccSessionRiskCap RccSessionRiskCap(double paramA, double paramB, double paramC)
		{
			return RccSessionRiskCap(Input, paramA, paramB, paramC);
		}

		public RccSessionRiskCap RccSessionRiskCap(ISeries<double> input, double paramA, double paramB, double paramC)
		{
			if (cacheRccSessionRiskCap != null)
				for (int idx = 0; idx < cacheRccSessionRiskCap.Length; idx++)
					if (cacheRccSessionRiskCap[idx] != null && Math.Abs(cacheRccSessionRiskCap[idx].ParamA - paramA) < 1e-9 && Math.Abs(cacheRccSessionRiskCap[idx].ParamB - paramB) < 1e-9 && Math.Abs(cacheRccSessionRiskCap[idx].ParamC - paramC) < 1e-9 && cacheRccSessionRiskCap[idx].EqualsInput(input))
						return cacheRccSessionRiskCap[idx];
			return CacheIndicator<RccSessionRiskCap>(new RccSessionRiskCap() { ParamA = paramA, ParamB = paramB, ParamC = paramC }, input, ref cacheRccSessionRiskCap);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccSessionRiskCap RccSessionRiskCap(double paramA, double paramB, double paramC)
		{
			return indicator.RccSessionRiskCap(Input, paramA, paramB, paramC);
		}

		public Indicators.RccSessionRiskCap RccSessionRiskCap(ISeries<double> input, double paramA, double paramB, double paramC)
		{
			return indicator.RccSessionRiskCap(input, paramA, paramB, paramC);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccSessionRiskCap RccSessionRiskCap(double paramA, double paramB, double paramC)
		{
			return indicator.RccSessionRiskCap(Input, paramA, paramB, paramC);
		}

		public Indicators.RccSessionRiskCap RccSessionRiskCap(ISeries<double> input, double paramA, double paramB, double paramC)
		{
			return indicator.RccSessionRiskCap(input, paramA, paramB, paramC);
		}
	}
}
#endregion
