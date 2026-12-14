// RCC Criterio Kelly Fraccional para NinjaTrader 8.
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
	public class RccKellySizing : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Criterio Kelly Fraccional";
				Description = "Calcula el porcentaje óptimo de riesgo con Half-Kelly a partir de tu Win Rate y R:R. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				ParamA = 48;
				ParamB = 2;
				ParamC = 0.5;
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccKellySizingGuia", "RCC Criterio Kelly Fraccional\nCampos: Parametro principal=48 | Parametro secundario=2 | Parametro auxiliar=0.5\nEsperado: Calcula el porcentaje óptimo de riesgo con Half-Kelly a partir de tu Win Rate y R:R.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			double w = Math.Min(0.99, Math.Max(0.01, ParamA / 100.0));
			double r = Math.Max(0.1, ParamB);
			double kelly = Math.Max(0.0, w - ((1.0 - w) / r)) * 100.0;
			double frac = kelly * Math.Max(0.1, ParamC);
			string txt = string.Format(CultureInfo.InvariantCulture, "Kelly pleno: {0:0.00}% | Fraccional: {1:0.00}%", kelly, frac);
			Draw.TextFixed(this, "RccKellySizing", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.Black, Brushes.White, 96);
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
		private RccKellySizing[] cacheRccKellySizing;
		public RccKellySizing RccKellySizing(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return RccKellySizing(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public RccKellySizing RccKellySizing(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			if (cacheRccKellySizing != null)
				for (int idx = 0; idx < cacheRccKellySizing.Length; idx++)
					if (cacheRccKellySizing[idx] != null && Math.Abs(cacheRccKellySizing[idx].ParamA - paramA) < 1e-9 && Math.Abs(cacheRccKellySizing[idx].ParamB - paramB) < 1e-9 && Math.Abs(cacheRccKellySizing[idx].ParamC - paramC) < 1e-9 && cacheRccKellySizing[idx].MostrarGuia == mostrarGuia && cacheRccKellySizing[idx].EqualsInput(input))
						return cacheRccKellySizing[idx];
			return CacheIndicator<RccKellySizing>(new RccKellySizing() { ParamA = paramA, ParamB = paramB, ParamC = paramC, MostrarGuia = mostrarGuia }, input, ref cacheRccKellySizing);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccKellySizing RccKellySizing(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccKellySizing(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccKellySizing RccKellySizing(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccKellySizing(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccKellySizing RccKellySizing(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccKellySizing(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccKellySizing RccKellySizing(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccKellySizing(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}
#endregion
