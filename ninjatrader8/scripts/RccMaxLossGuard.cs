// RCC Alerta Límite Diario para NinjaTrader 8.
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
	public class RccMaxLossGuard : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Alerta Límite Diario";
				Description = "Calcula cuántos stops completos caben dentro de tu pérdida máxima diaria permitida. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				ParamA = 500;
				ParamB = 20;
				ParamC = 2;
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccMaxLossGuardGuia", "RCC Alerta Límite Diario\nCampos: Parametro principal=500 | Parametro secundario=20 | Parametro auxiliar=2\nEsperado: Calcula cuántos stops completos caben dentro de tu pérdida máxima diaria permitida.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			double pv = Instrument.MasterInstrument.PointValue;
			double costPerTrade = Math.Max(1.0, ParamB * pv * Math.Max(1.0, ParamC));
			int trades = (int)Math.Floor(ParamA / costPerTrade);
			string txt = string.Format(CultureInfo.InvariantCulture, "Limite ${0:0} | Riesgo/op ${1:0.00} | Cupo: {2} stops", ParamA, costPerTrade, trades);
			Draw.TextFixed(this, "RccMaxLossGuard", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.Black, Brushes.White, 96);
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
		private RccMaxLossGuard[] cacheRccMaxLossGuard;
		public RccMaxLossGuard RccMaxLossGuard(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return RccMaxLossGuard(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public RccMaxLossGuard RccMaxLossGuard(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			if (cacheRccMaxLossGuard != null)
				for (int idx = 0; idx < cacheRccMaxLossGuard.Length; idx++)
					if (cacheRccMaxLossGuard[idx] != null && Math.Abs(cacheRccMaxLossGuard[idx].ParamA - paramA) < 1e-9 && Math.Abs(cacheRccMaxLossGuard[idx].ParamB - paramB) < 1e-9 && Math.Abs(cacheRccMaxLossGuard[idx].ParamC - paramC) < 1e-9 && cacheRccMaxLossGuard[idx].MostrarGuia == mostrarGuia && cacheRccMaxLossGuard[idx].EqualsInput(input))
						return cacheRccMaxLossGuard[idx];
			return CacheIndicator<RccMaxLossGuard>(new RccMaxLossGuard() { ParamA = paramA, ParamB = paramB, ParamC = paramC, MostrarGuia = mostrarGuia }, input, ref cacheRccMaxLossGuard);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccMaxLossGuard RccMaxLossGuard(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccMaxLossGuard(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccMaxLossGuard RccMaxLossGuard(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccMaxLossGuard(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccMaxLossGuard RccMaxLossGuard(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccMaxLossGuard(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccMaxLossGuard RccMaxLossGuard(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccMaxLossGuard(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}
#endregion
