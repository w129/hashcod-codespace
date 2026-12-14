// RCC Win Rate Mínimo para NinjaTrader 8.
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
	public class RccWinRateNeeded : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Win Rate Mínimo";
				Description = "Calcula la tasa de acierto mínima necesaria para ser rentable con tu R:R objetivo. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				ParamA = 2;
				ParamB = 0;
				ParamC = 0;
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccWinRateNeededGuia", "RCC Win Rate Mínimo\nCampos: Parametro principal=2 | Parametro secundario=0 | Parametro auxiliar=0\nEsperado: Calcula la tasa de acierto mínima necesaria para ser rentable con tu R:R objetivo.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			double rr = Math.Max(0.1, ParamA);
			double wr = (1.0 / (1.0 + rr)) * 100.0;
			string txt = string.Format(CultureInfo.InvariantCulture, "Para R:R 1:{0:0.00} necesitas Win Rate > {1:0.0}%", rr, wr);
			Draw.TextFixed(this, "RccWinRateNeeded", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.Black, Brushes.White, 96);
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
		private RccWinRateNeeded[] cacheRccWinRateNeeded;
		public RccWinRateNeeded RccWinRateNeeded(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return RccWinRateNeeded(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public RccWinRateNeeded RccWinRateNeeded(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			if (cacheRccWinRateNeeded != null)
				for (int idx = 0; idx < cacheRccWinRateNeeded.Length; idx++)
					if (cacheRccWinRateNeeded[idx] != null && Math.Abs(cacheRccWinRateNeeded[idx].ParamA - paramA) < 1e-9 && Math.Abs(cacheRccWinRateNeeded[idx].ParamB - paramB) < 1e-9 && Math.Abs(cacheRccWinRateNeeded[idx].ParamC - paramC) < 1e-9 && cacheRccWinRateNeeded[idx].MostrarGuia == mostrarGuia && cacheRccWinRateNeeded[idx].EqualsInput(input))
						return cacheRccWinRateNeeded[idx];
			return CacheIndicator<RccWinRateNeeded>(new RccWinRateNeeded() { ParamA = paramA, ParamB = paramB, ParamC = paramC, MostrarGuia = mostrarGuia }, input, ref cacheRccWinRateNeeded);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccWinRateNeeded RccWinRateNeeded(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccWinRateNeeded(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccWinRateNeeded RccWinRateNeeded(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccWinRateNeeded(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccWinRateNeeded RccWinRateNeeded(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccWinRateNeeded(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccWinRateNeeded RccWinRateNeeded(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccWinRateNeeded(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}
#endregion
