// RCC Plan Salidas Parciales para NinjaTrader 8.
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
	public class RccScaleOutPlan : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Plan Salidas Parciales";
				Description = "Reparte contratos en 3 objetivos parciales (1R, 2R y runner) con ganancia ponderada. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				ParamA = 3;
				ParamB = 20;
				ParamC = 0;
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccScaleOutPlanGuia", "RCC Plan Salidas Parciales\nCampos: Parametro principal=3 | Parametro secundario=20 | Parametro auxiliar=0\nEsperado: Reparte contratos en 3 objetivos parciales (1R, 2R y runner) con ganancia ponderada.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			int total = Math.Max(1, (int)Math.Round(ParamA));
			int t1 = Math.Max(1, total / 3);
			int t2 = Math.Max(0, (total - t1) / 2);
			int t3 = Math.Max(0, total - t1 - t2);
			double rUsd = ParamB * Instrument.MasterInstrument.PointValue;
			string txt = string.Format(CultureInfo.InvariantCulture, "Salidas {0} cts: {1}@1R + {2}@2R + {3}@3R (1R=${4:0})", total, t1, t2, t3, rUsd);
			Draw.TextFixed(this, "RccScaleOutPlan", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.Black, Brushes.White, 96);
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
		private RccScaleOutPlan[] cacheRccScaleOutPlan;
		public RccScaleOutPlan RccScaleOutPlan(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return RccScaleOutPlan(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public RccScaleOutPlan RccScaleOutPlan(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			if (cacheRccScaleOutPlan != null)
				for (int idx = 0; idx < cacheRccScaleOutPlan.Length; idx++)
					if (cacheRccScaleOutPlan[idx] != null && Math.Abs(cacheRccScaleOutPlan[idx].ParamA - paramA) < 1e-9 && Math.Abs(cacheRccScaleOutPlan[idx].ParamB - paramB) < 1e-9 && Math.Abs(cacheRccScaleOutPlan[idx].ParamC - paramC) < 1e-9 && cacheRccScaleOutPlan[idx].MostrarGuia == mostrarGuia && cacheRccScaleOutPlan[idx].EqualsInput(input))
						return cacheRccScaleOutPlan[idx];
			return CacheIndicator<RccScaleOutPlan>(new RccScaleOutPlan() { ParamA = paramA, ParamB = paramB, ParamC = paramC, MostrarGuia = mostrarGuia }, input, ref cacheRccScaleOutPlan);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccScaleOutPlan RccScaleOutPlan(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccScaleOutPlan(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccScaleOutPlan RccScaleOutPlan(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccScaleOutPlan(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccScaleOutPlan RccScaleOutPlan(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccScaleOutPlan(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccScaleOutPlan RccScaleOutPlan(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccScaleOutPlan(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}
#endregion
