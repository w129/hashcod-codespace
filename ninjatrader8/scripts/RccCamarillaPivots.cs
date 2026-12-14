// RCC Pivotes Camarilla para NinjaTrader 8.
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
	public class RccCamarillaPivots : Indicator
	{
		private double curHigh;
		private double curLow;
		private double curClose;
		private double prevHigh;
		private double prevLow;
		private double prevClose;
		private bool hasPrev;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Pivotes Camarilla";
				Description = "Niveles intradía Camarilla H3, H4, L3 y L4 para reversiones y rupturas de rango. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				AddPlot(new Stroke(Brushes.Gold, 2), PlotStyle.Line, "Pivot");
				AddPlot(Brushes.Crimson, "R1");
				AddPlot(Brushes.DarkOrange, "R2");
				AddPlot(Brushes.ForestGreen, "S1");
				AddPlot(Brushes.Teal, "S2");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccCamarillaPivotsGuia", "RCC Pivotes Camarilla\nCampos: Sin parametros obligatorios (MostrarGuia=true)\nEsperado: Niveles intradía Camarilla H3, H4, L3 y L4 para reversiones y rupturas de rango.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar == 0) { curHigh = High[0]; curLow = Low[0]; curClose = Close[0]; return; }
			if (Bars.IsFirstBarOfSession)
			{
				prevHigh = curHigh; prevLow = curLow; prevClose = curClose; hasPrev = true;
				curHigh = High[0]; curLow = Low[0]; curClose = Close[0];
			}
			else
			{
				if (High[0] > curHigh) curHigh = High[0];
				if (Low[0] < curLow) curLow = Low[0];
				curClose = Close[0];
			}
			if (!hasPrev) return;
			double rng = prevHigh - prevLow;
			double pp = (prevHigh + prevLow + prevClose) / 3.0;
			Values[0][0] = pp;
			Values[1][0] = prevClose + rng * 1.1 / 4.0;
			Values[2][0] = prevClose + rng * 1.1 / 2.0;
			Values[3][0] = prevClose - rng * 1.1 / 4.0;
			Values[4][0] = prevClose - rng * 1.1 / 2.0;
		}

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
		private RccCamarillaPivots[] cacheRccCamarillaPivots;
		public RccCamarillaPivots RccCamarillaPivots(bool mostrarGuia)
		{
			return RccCamarillaPivots(Input, mostrarGuia);
		}

		public RccCamarillaPivots RccCamarillaPivots(ISeries<double> input, bool mostrarGuia)
		{
			if (cacheRccCamarillaPivots != null)
				for (int idx = 0; idx < cacheRccCamarillaPivots.Length; idx++)
					if (cacheRccCamarillaPivots[idx] != null && cacheRccCamarillaPivots[idx].MostrarGuia == mostrarGuia && cacheRccCamarillaPivots[idx].EqualsInput(input))
						return cacheRccCamarillaPivots[idx];
			return CacheIndicator<RccCamarillaPivots>(new RccCamarillaPivots() { MostrarGuia = mostrarGuia }, input, ref cacheRccCamarillaPivots);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccCamarillaPivots RccCamarillaPivots(bool mostrarGuia)
		{
			return indicator.RccCamarillaPivots(Input, mostrarGuia);
		}

		public Indicators.RccCamarillaPivots RccCamarillaPivots(ISeries<double> input, bool mostrarGuia)
		{
			return indicator.RccCamarillaPivots(input, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccCamarillaPivots RccCamarillaPivots(bool mostrarGuia)
		{
			return indicator.RccCamarillaPivots(Input, mostrarGuia);
		}

		public Indicators.RccCamarillaPivots RccCamarillaPivots(ISeries<double> input, bool mostrarGuia)
		{
			return indicator.RccCamarillaPivots(input, mostrarGuia);
		}
	}
}
#endregion
