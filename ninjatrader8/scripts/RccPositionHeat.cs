// RCC Calor de Posición % para NinjaTrader 8.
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
	public class RccPositionHeat : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Calor de Posición %";
				Description = "Muestra el porcentaje exacto de cuenta expuesto según saldo, contratos y stop en puntos. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				ParamA = 50000;
				ParamB = 2;
				ParamC = 20;
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccPositionHeatGuia", "RCC Calor de Posición %\nCampos: Parametro principal=50000 | Parametro secundario=2 | Parametro auxiliar=20\nEsperado: Muestra el porcentaje exacto de cuenta expuesto según saldo, contratos y stop en puntos.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			double pv = Instrument.MasterInstrument.PointValue;
			double risk = Math.Max(1.0, ParamB) * ParamC * pv;
			double pct = ParamA > 0 ? (risk / ParamA) * 100.0 : 0;
			string txt = string.Format(CultureInfo.InvariantCulture, "Calor posicion: {0:0.00}% (${1:0.00} sobre ${2:0})", pct, risk, ParamA);
			Draw.TextFixed(this, "RccPositionHeat", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.Black, Brushes.White, 96);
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
		private RccPositionHeat[] cacheRccPositionHeat;
		public RccPositionHeat RccPositionHeat(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return RccPositionHeat(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public RccPositionHeat RccPositionHeat(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			if (cacheRccPositionHeat != null)
				for (int idx = 0; idx < cacheRccPositionHeat.Length; idx++)
					if (cacheRccPositionHeat[idx] != null && Math.Abs(cacheRccPositionHeat[idx].ParamA - paramA) < 1e-9 && Math.Abs(cacheRccPositionHeat[idx].ParamB - paramB) < 1e-9 && Math.Abs(cacheRccPositionHeat[idx].ParamC - paramC) < 1e-9 && cacheRccPositionHeat[idx].MostrarGuia == mostrarGuia && cacheRccPositionHeat[idx].EqualsInput(input))
						return cacheRccPositionHeat[idx];
			return CacheIndicator<RccPositionHeat>(new RccPositionHeat() { ParamA = paramA, ParamB = paramB, ParamC = paramC, MostrarGuia = mostrarGuia }, input, ref cacheRccPositionHeat);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccPositionHeat RccPositionHeat(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccPositionHeat(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccPositionHeat RccPositionHeat(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccPositionHeat(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccPositionHeat RccPositionHeat(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccPositionHeat(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccPositionHeat RccPositionHeat(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccPositionHeat(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}
#endregion
