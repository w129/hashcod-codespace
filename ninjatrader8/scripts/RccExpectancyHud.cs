// RCC Esperanza Matemática para NinjaTrader 8.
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
	public class RccExpectancyHud : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Esperanza Matemática";
				Description = "Muestra la esperanza en R por operación a partir de tu win rate y relación riesgo/beneficio. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				ParamA = 45;
				ParamB = 2.2;
				ParamC = 200;
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccExpectancyHudGuia", "RCC Esperanza Matemática\nCampos: Parametro principal=45 | Parametro secundario=2.2 | Parametro auxiliar=200\nEsperado: Muestra la esperanza en R por operación a partir de tu win rate y relación riesgo/beneficio.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			double w = Math.Min(1.0, Math.Max(0.0, ParamA / 100.0));
			double expR = (w * ParamB) - (1.0 - w);
			double expUsd = expR * ParamC;
			string txt = string.Format(CultureInfo.InvariantCulture, "Esperanza: {0:+0.00;-0.00}R (${1:+0.00;-0.00}/op)", expR, expUsd);
			Draw.TextFixed(this, "RccExpectancyHud", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.Black, Brushes.White, 96);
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
		private RccExpectancyHud[] cacheRccExpectancyHud;
		public RccExpectancyHud RccExpectancyHud(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return RccExpectancyHud(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public RccExpectancyHud RccExpectancyHud(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			if (cacheRccExpectancyHud != null)
				for (int idx = 0; idx < cacheRccExpectancyHud.Length; idx++)
					if (cacheRccExpectancyHud[idx] != null && Math.Abs(cacheRccExpectancyHud[idx].ParamA - paramA) < 1e-9 && Math.Abs(cacheRccExpectancyHud[idx].ParamB - paramB) < 1e-9 && Math.Abs(cacheRccExpectancyHud[idx].ParamC - paramC) < 1e-9 && cacheRccExpectancyHud[idx].MostrarGuia == mostrarGuia && cacheRccExpectancyHud[idx].EqualsInput(input))
						return cacheRccExpectancyHud[idx];
			return CacheIndicator<RccExpectancyHud>(new RccExpectancyHud() { ParamA = paramA, ParamB = paramB, ParamC = paramC, MostrarGuia = mostrarGuia }, input, ref cacheRccExpectancyHud);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccExpectancyHud RccExpectancyHud(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccExpectancyHud(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccExpectancyHud RccExpectancyHud(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccExpectancyHud(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccExpectancyHud RccExpectancyHud(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccExpectancyHud(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccExpectancyHud RccExpectancyHud(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccExpectancyHud(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}
#endregion
