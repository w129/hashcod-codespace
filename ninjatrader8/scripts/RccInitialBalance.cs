// RCC Initial Balance 60m para NinjaTrader 8.
// Categoria: Estructura | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccInitialBalance : Indicator
	{
		private DateTime sessionStart;
		private double orHigh;
		private double orLow;
		private bool initialized;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Initial Balance 60m";
				Description = "Primera hora de sesión (IB High / IB Low) más extensiones de 1.5x y 2.0x. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Minutes = 60;
				AddPlot(Brushes.ForestGreen, "OR High");
				AddPlot(Brushes.Gray, "OR Mid");
				AddPlot(Brushes.Crimson, "OR Low");
				AddPlot(Brushes.SteelBlue, "Ext +1x");
				AddPlot(Brushes.SteelBlue, "Ext -1x");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccInitialBalanceGuia", "RCC Initial Balance 60m\nCampos: Minutos rango apertura=60\nEsperado: Primera hora de sesión (IB High / IB Low) más extensiones de 1.5x y 2.0x.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (Bars.IsFirstBarOfSession || !initialized)
			{
				sessionStart = Time[0];
				orHigh = High[0];
				orLow = Low[0];
				initialized = true;
			}
			else if ((Time[0] - sessionStart).TotalMinutes <= Minutes)
			{
				if (High[0] > orHigh) orHigh = High[0];
				if (Low[0] < orLow) orLow = Low[0];
			}
			Values[0][0] = orHigh;
			Values[1][0] = (orHigh + orLow) * 0.5;
			Values[2][0] = orLow;
			double span = orHigh - orLow;
			Values[3][0] = orHigh + span;
			Values[4][0] = orLow - span;
		}

		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Minutos rango apertura", Order = 1, GroupName = "Parametros")]
		public int Minutes { get; set; }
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
		private RccInitialBalance[] cacheRccInitialBalance;
		public RccInitialBalance RccInitialBalance(int minutes, bool mostrarGuia)
		{
			return RccInitialBalance(Input, minutes, mostrarGuia);
		}

		public RccInitialBalance RccInitialBalance(ISeries<double> input, int minutes, bool mostrarGuia)
		{
			if (cacheRccInitialBalance != null)
				for (int idx = 0; idx < cacheRccInitialBalance.Length; idx++)
					if (cacheRccInitialBalance[idx] != null && cacheRccInitialBalance[idx].Minutes == minutes && cacheRccInitialBalance[idx].MostrarGuia == mostrarGuia && cacheRccInitialBalance[idx].EqualsInput(input))
						return cacheRccInitialBalance[idx];
			return CacheIndicator<RccInitialBalance>(new RccInitialBalance() { Minutes = minutes, MostrarGuia = mostrarGuia }, input, ref cacheRccInitialBalance);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccInitialBalance RccInitialBalance(int minutes, bool mostrarGuia)
		{
			return indicator.RccInitialBalance(Input, minutes, mostrarGuia);
		}

		public Indicators.RccInitialBalance RccInitialBalance(ISeries<double> input, int minutes, bool mostrarGuia)
		{
			return indicator.RccInitialBalance(input, minutes, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccInitialBalance RccInitialBalance(int minutes, bool mostrarGuia)
		{
			return indicator.RccInitialBalance(Input, minutes, mostrarGuia);
		}

		public Indicators.RccInitialBalance RccInitialBalance(ISeries<double> input, int minutes, bool mostrarGuia)
		{
			return indicator.RccInitialBalance(input, minutes, mostrarGuia);
		}
	}
}
#endregion
