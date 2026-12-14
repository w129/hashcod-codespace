// RCC Rango Apertura 30m para NinjaTrader 8.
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
	public class RccOpeningRange30 : Indicator
	{
		private DateTime sessionStart;
		private double orHigh;
		private double orLow;
		private bool initialized;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Rango Apertura 30m";
				Description = "Rango de apertura de 30 minutos con extensiones de proyección de 1x. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Minutes = 30;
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
				Draw.TextFixed(this, "RccOpeningRange30Guia", "RCC Rango Apertura 30m\nCampos: Minutos rango apertura=30\nEsperado: Rango de apertura de 30 minutos con extensiones de proyección de 1x.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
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
		private RccOpeningRange30[] cacheRccOpeningRange30;
		public RccOpeningRange30 RccOpeningRange30(int minutes, bool mostrarGuia)
		{
			return RccOpeningRange30(Input, minutes, mostrarGuia);
		}

		public RccOpeningRange30 RccOpeningRange30(ISeries<double> input, int minutes, bool mostrarGuia)
		{
			if (cacheRccOpeningRange30 != null)
				for (int idx = 0; idx < cacheRccOpeningRange30.Length; idx++)
					if (cacheRccOpeningRange30[idx] != null && cacheRccOpeningRange30[idx].Minutes == minutes && cacheRccOpeningRange30[idx].MostrarGuia == mostrarGuia && cacheRccOpeningRange30[idx].EqualsInput(input))
						return cacheRccOpeningRange30[idx];
			return CacheIndicator<RccOpeningRange30>(new RccOpeningRange30() { Minutes = minutes, MostrarGuia = mostrarGuia }, input, ref cacheRccOpeningRange30);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccOpeningRange30 RccOpeningRange30(int minutes, bool mostrarGuia)
		{
			return indicator.RccOpeningRange30(Input, minutes, mostrarGuia);
		}

		public Indicators.RccOpeningRange30 RccOpeningRange30(ISeries<double> input, int minutes, bool mostrarGuia)
		{
			return indicator.RccOpeningRange30(input, minutes, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccOpeningRange30 RccOpeningRange30(int minutes, bool mostrarGuia)
		{
			return indicator.RccOpeningRange30(Input, minutes, mostrarGuia);
		}

		public Indicators.RccOpeningRange30 RccOpeningRange30(ISeries<double> input, int minutes, bool mostrarGuia)
		{
			return indicator.RccOpeningRange30(input, minutes, mostrarGuia);
		}
	}
}
#endregion
