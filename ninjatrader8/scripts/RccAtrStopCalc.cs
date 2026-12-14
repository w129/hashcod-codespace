// RCC Calculadora Stop ATR para NinjaTrader 8.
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
	public class RccAtrStopCalc : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Calculadora Stop ATR";
				Description = "Muestra en vivo el stop en ticks, puntos y dólares equivalente a 1.5x ATR por contrato. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				ParamA = 14;
				ParamB = 1.5;
				ParamC = 250;
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccAtrStopCalcGuia", "RCC Calculadora Stop ATR\nCampos: Parametro principal=14 | Parametro secundario=1.5 | Parametro auxiliar=250\nEsperado: Muestra en vivo el stop en ticks, puntos y dólares equivalente a 1.5x ATR por contrato.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < (int)Math.Max(2, ParamA)) return;
			double atr = ATR((int)Math.Max(2, ParamA))[0] * Math.Max(0.25, ParamB);
			double ticks = atr / Math.Max(1e-9, TickSize);
			double dollars = atr * Instrument.MasterInstrument.PointValue;
			int cts = dollars > 0 ? (int)Math.Floor(ParamC / dollars) : 0;
			string txt = string.Format(CultureInfo.InvariantCulture, "Stop ATR: {0:0} ticks (${1:0.00}/ct) | Caben {2} cts en ${3:0}", ticks, dollars, cts, ParamC);
			Draw.TextFixed(this, "RccAtrStopCalc", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.Black, Brushes.White, 96);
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
		private RccAtrStopCalc[] cacheRccAtrStopCalc;
		public RccAtrStopCalc RccAtrStopCalc(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return RccAtrStopCalc(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public RccAtrStopCalc RccAtrStopCalc(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			if (cacheRccAtrStopCalc != null)
				for (int idx = 0; idx < cacheRccAtrStopCalc.Length; idx++)
					if (cacheRccAtrStopCalc[idx] != null && Math.Abs(cacheRccAtrStopCalc[idx].ParamA - paramA) < 1e-9 && Math.Abs(cacheRccAtrStopCalc[idx].ParamB - paramB) < 1e-9 && Math.Abs(cacheRccAtrStopCalc[idx].ParamC - paramC) < 1e-9 && cacheRccAtrStopCalc[idx].MostrarGuia == mostrarGuia && cacheRccAtrStopCalc[idx].EqualsInput(input))
						return cacheRccAtrStopCalc[idx];
			return CacheIndicator<RccAtrStopCalc>(new RccAtrStopCalc() { ParamA = paramA, ParamB = paramB, ParamC = paramC, MostrarGuia = mostrarGuia }, input, ref cacheRccAtrStopCalc);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccAtrStopCalc RccAtrStopCalc(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccAtrStopCalc(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccAtrStopCalc RccAtrStopCalc(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccAtrStopCalc(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccAtrStopCalc RccAtrStopCalc(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccAtrStopCalc(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccAtrStopCalc RccAtrStopCalc(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccAtrStopCalc(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}
#endregion
