// RCC Panel Ratio R:R para NinjaTrader 8.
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
	public class RccRiskRewardBox : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Panel Ratio R:R";
				Description = "Muestra en esquina del gráfico el ratio riesgo/beneficio, riesgo en $ y ganancia objetivo. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				ParamA = 20;
				ParamB = 40;
				ParamC = 1;
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccRiskRewardBoxGuia", "RCC Panel Ratio R:R\nCampos: Parametro principal=20 | Parametro secundario=40 | Parametro auxiliar=1\nEsperado: Muestra en esquina del gráfico el ratio riesgo/beneficio, riesgo en $ y ganancia objetivo.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			double pv = Instrument.MasterInstrument.PointValue;
			double risk = ParamA * pv * Math.Max(1.0, ParamC);
			double reward = ParamB * pv * Math.Max(1.0, ParamC);
			double rr = risk > 0 ? reward / risk : 0;
			string txt = string.Format(CultureInfo.InvariantCulture, "R:R 1:{0:0.00} | Riesgo ${1:0.00} | Objetivo ${2:0.00}", rr, risk, reward);
			Draw.TextFixed(this, "RccRiskRewardBox", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.Black, Brushes.White, 96);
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
		private RccRiskRewardBox[] cacheRccRiskRewardBox;
		public RccRiskRewardBox RccRiskRewardBox(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return RccRiskRewardBox(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public RccRiskRewardBox RccRiskRewardBox(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			if (cacheRccRiskRewardBox != null)
				for (int idx = 0; idx < cacheRccRiskRewardBox.Length; idx++)
					if (cacheRccRiskRewardBox[idx] != null && Math.Abs(cacheRccRiskRewardBox[idx].ParamA - paramA) < 1e-9 && Math.Abs(cacheRccRiskRewardBox[idx].ParamB - paramB) < 1e-9 && Math.Abs(cacheRccRiskRewardBox[idx].ParamC - paramC) < 1e-9 && cacheRccRiskRewardBox[idx].MostrarGuia == mostrarGuia && cacheRccRiskRewardBox[idx].EqualsInput(input))
						return cacheRccRiskRewardBox[idx];
			return CacheIndicator<RccRiskRewardBox>(new RccRiskRewardBox() { ParamA = paramA, ParamB = paramB, ParamC = paramC, MostrarGuia = mostrarGuia }, input, ref cacheRccRiskRewardBox);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccRiskRewardBox RccRiskRewardBox(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccRiskRewardBox(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccRiskRewardBox RccRiskRewardBox(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccRiskRewardBox(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccRiskRewardBox RccRiskRewardBox(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccRiskRewardBox(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccRiskRewardBox RccRiskRewardBox(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccRiskRewardBox(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}
#endregion
