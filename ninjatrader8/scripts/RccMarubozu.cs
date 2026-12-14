// RCC Velas Marubozu para NinjaTrader 8.
// Categoria: Velas | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccMarubozu : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Velas Marubozu";
				Description = "Identifica velas de convicción casi sin mechas (cuerpo > 82% del rango). No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				MinBodyPct = 0.82;
				AddPlot(new Stroke(Brushes.ForestGreen, 3), PlotStyle.TriangleUp, "MaruBull");
				AddPlot(new Stroke(Brushes.Crimson, 3), PlotStyle.TriangleDown, "MaruBear");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccMarubozuGuia", "RCC Velas Marubozu\nCampos: Cuerpo minimo=0.82\nEsperado: Identifica velas de convicción casi sin mechas (cuerpo > 82% del rango).", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			double rng = Math.Max(TickSize, High[0] - Low[0]);
			double ratio = Math.Abs(Close[0] - Open[0]) / rng;
			if (ratio < MinBodyPct) return;
			if (Close[0] > Open[0]) Values[0][0] = Low[0] - TickSize * 3;
			else Values[1][0] = High[0] + TickSize * 3;
		}

		[NinjaScriptProperty]
		[Range(0.5, double.MaxValue)]
		[Display(Name = "Cuerpo minimo", Order = 1, GroupName = "Parametros")]
		public double MinBodyPct { get; set; }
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
		private RccMarubozu[] cacheRccMarubozu;
		public RccMarubozu RccMarubozu(double minBodyPct, bool mostrarGuia)
		{
			return RccMarubozu(Input, minBodyPct, mostrarGuia);
		}

		public RccMarubozu RccMarubozu(ISeries<double> input, double minBodyPct, bool mostrarGuia)
		{
			if (cacheRccMarubozu != null)
				for (int idx = 0; idx < cacheRccMarubozu.Length; idx++)
					if (cacheRccMarubozu[idx] != null && Math.Abs(cacheRccMarubozu[idx].MinBodyPct - minBodyPct) < 1e-9 && cacheRccMarubozu[idx].MostrarGuia == mostrarGuia && cacheRccMarubozu[idx].EqualsInput(input))
						return cacheRccMarubozu[idx];
			return CacheIndicator<RccMarubozu>(new RccMarubozu() { MinBodyPct = minBodyPct, MostrarGuia = mostrarGuia }, input, ref cacheRccMarubozu);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccMarubozu RccMarubozu(double minBodyPct, bool mostrarGuia)
		{
			return indicator.RccMarubozu(Input, minBodyPct, mostrarGuia);
		}

		public Indicators.RccMarubozu RccMarubozu(ISeries<double> input, double minBodyPct, bool mostrarGuia)
		{
			return indicator.RccMarubozu(input, minBodyPct, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccMarubozu RccMarubozu(double minBodyPct, bool mostrarGuia)
		{
			return indicator.RccMarubozu(Input, minBodyPct, mostrarGuia);
		}

		public Indicators.RccMarubozu RccMarubozu(ISeries<double> input, double minBodyPct, bool mostrarGuia)
		{
			return indicator.RccMarubozu(input, minBodyPct, mostrarGuia);
		}
	}
}
#endregion
