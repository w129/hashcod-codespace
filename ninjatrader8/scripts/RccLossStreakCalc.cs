// RCC Impacto Racha Negativa para NinjaTrader 8.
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
	public class RccLossStreakCalc : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Impacto Racha Negativa";
				Description = "Estima la caída acumulada de cuenta ante 3, 5 y 8 pérdidas consecutivas. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				ParamA = 50000;
				ParamB = 0.5;
				ParamC = 0;
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccLossStreakCalcGuia", "RCC Impacto Racha Negativa\nCampos: Parametro principal=50000 | Parametro secundario=0.5 | Parametro auxiliar=0\nEsperado: Estima la caída acumulada de cuenta ante 3, 5 y 8 pérdidas consecutivas.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			double r = Math.Min(50.0, Math.Max(0.05, ParamB)) / 100.0;
			double d3 = (1.0 - Math.Pow(1.0 - r, 3)) * 100.0;
			double d5 = (1.0 - Math.Pow(1.0 - r, 5)) * 100.0;
			double d8 = (1.0 - Math.Pow(1.0 - r, 8)) * 100.0;
			string txt = string.Format(CultureInfo.InvariantCulture, "Racha negativa | 3L: -{0:0.00}% | 5L: -{1:0.00}% | 8L: -{2:0.00}%", d3, d5, d8);
			Draw.TextFixed(this, "RccLossStreakCalc", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.Black, Brushes.White, 96);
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
		private RccLossStreakCalc[] cacheRccLossStreakCalc;
		public RccLossStreakCalc RccLossStreakCalc(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return RccLossStreakCalc(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public RccLossStreakCalc RccLossStreakCalc(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			if (cacheRccLossStreakCalc != null)
				for (int idx = 0; idx < cacheRccLossStreakCalc.Length; idx++)
					if (cacheRccLossStreakCalc[idx] != null && Math.Abs(cacheRccLossStreakCalc[idx].ParamA - paramA) < 1e-9 && Math.Abs(cacheRccLossStreakCalc[idx].ParamB - paramB) < 1e-9 && Math.Abs(cacheRccLossStreakCalc[idx].ParamC - paramC) < 1e-9 && cacheRccLossStreakCalc[idx].MostrarGuia == mostrarGuia && cacheRccLossStreakCalc[idx].EqualsInput(input))
						return cacheRccLossStreakCalc[idx];
			return CacheIndicator<RccLossStreakCalc>(new RccLossStreakCalc() { ParamA = paramA, ParamB = paramB, ParamC = paramC, MostrarGuia = mostrarGuia }, input, ref cacheRccLossStreakCalc);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccLossStreakCalc RccLossStreakCalc(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccLossStreakCalc(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccLossStreakCalc RccLossStreakCalc(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccLossStreakCalc(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccLossStreakCalc RccLossStreakCalc(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccLossStreakCalc(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccLossStreakCalc RccLossStreakCalc(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccLossStreakCalc(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}
#endregion
