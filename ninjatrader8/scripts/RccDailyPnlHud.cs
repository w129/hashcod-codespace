// RCC Monitor Rango & Riesgo para NinjaTrader 8.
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
	public class RccDailyPnlHud : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Monitor Rango & Riesgo";
				Description = "HUD compacto con riesgo por contrato, stop ATR sugerido y límite diario configurado. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				ParamA = 500;
				ParamB = 14;
				ParamC = 1.5;
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccDailyPnlHudGuia", "RCC Monitor Rango & Riesgo\nCampos: Parametro principal=500 | Parametro secundario=14 | Parametro auxiliar=1.5\nEsperado: HUD compacto con riesgo por contrato, stop ATR sugerido y límite diario configurado.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < (int)Math.Max(2, ParamB)) return;
			double pv = Instrument.MasterInstrument.PointValue;
			double stopPts = ATR((int)Math.Max(2, ParamB))[0] * Math.Max(0.25, ParamC);
			double risk1 = stopPts * pv;
			string txt = string.Format(CultureInfo.InvariantCulture, "Limite ${0:0} | Stop ATR {1:0.00} pts (${2:0.00}/ct)", ParamA, stopPts, risk1);
			Draw.TextFixed(this, "RccDailyPnlHud", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.Black, Brushes.White, 96);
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
		private RccDailyPnlHud[] cacheRccDailyPnlHud;
		public RccDailyPnlHud RccDailyPnlHud(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return RccDailyPnlHud(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public RccDailyPnlHud RccDailyPnlHud(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			if (cacheRccDailyPnlHud != null)
				for (int idx = 0; idx < cacheRccDailyPnlHud.Length; idx++)
					if (cacheRccDailyPnlHud[idx] != null && Math.Abs(cacheRccDailyPnlHud[idx].ParamA - paramA) < 1e-9 && Math.Abs(cacheRccDailyPnlHud[idx].ParamB - paramB) < 1e-9 && Math.Abs(cacheRccDailyPnlHud[idx].ParamC - paramC) < 1e-9 && cacheRccDailyPnlHud[idx].MostrarGuia == mostrarGuia && cacheRccDailyPnlHud[idx].EqualsInput(input))
						return cacheRccDailyPnlHud[idx];
			return CacheIndicator<RccDailyPnlHud>(new RccDailyPnlHud() { ParamA = paramA, ParamB = paramB, ParamC = paramC, MostrarGuia = mostrarGuia }, input, ref cacheRccDailyPnlHud);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccDailyPnlHud RccDailyPnlHud(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccDailyPnlHud(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccDailyPnlHud RccDailyPnlHud(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccDailyPnlHud(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccDailyPnlHud RccDailyPnlHud(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccDailyPnlHud(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccDailyPnlHud RccDailyPnlHud(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccDailyPnlHud(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}
#endregion
