// RCC Stop Adaptativo Volatilidad para NinjaTrader 8.
// Categoria: Multi-Mercado | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccVolatilityStop : Indicator
	{
		private double stopLine;
		private int dir = 1;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Stop Adaptativo Volatilidad";
				Description = "Línea de parada adaptativa que sigue al precio a distancia de 2.5× ATR sin retroceder. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 14;
				Multiplier = 2.5;
				AddPlot(new Stroke(Brushes.ForestGreen, 2), PlotStyle.Line, "VolStop");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccVolatilityStopGuia", "RCC Stop Adaptativo Volatilidad\nCampos: Periodo=14 | Factor=2.5\nEsperado: Línea de parada adaptativa que sigue al precio a distancia de 2.5× ATR sin retroceder.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) { stopLine = Close[0]; return; }
			double dist = ATR(Period)[0] * Multiplier;
			if (dir == 1) { stopLine = Math.Max(stopLine, Close[0] - dist); if (Close[0] < stopLine) { dir = -1; stopLine = Close[0] + dist; } }
			else { stopLine = Math.Min(stopLine, Close[0] + dist); if (Close[0] > stopLine) { dir = 1; stopLine = Close[0] - dist; } }
			Values[0][0] = stopLine;
			PlotBrushes[0][0] = dir == 1 ? Brushes.ForestGreen : Brushes.Crimson;
		}

		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Periodo", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(0.1, double.MaxValue)]
		[Display(Name = "Factor", Order = 2, GroupName = "Parametros")]
		public double Multiplier { get; set; }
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
		private RccVolatilityStop[] cacheRccVolatilityStop;
		public RccVolatilityStop RccVolatilityStop(int period, double multiplier, bool mostrarGuia)
		{
			return RccVolatilityStop(Input, period, multiplier, mostrarGuia);
		}

		public RccVolatilityStop RccVolatilityStop(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccVolatilityStop != null)
				for (int idx = 0; idx < cacheRccVolatilityStop.Length; idx++)
					if (cacheRccVolatilityStop[idx] != null && cacheRccVolatilityStop[idx].Period == period && Math.Abs(cacheRccVolatilityStop[idx].Multiplier - multiplier) < 1e-9 && cacheRccVolatilityStop[idx].MostrarGuia == mostrarGuia && cacheRccVolatilityStop[idx].EqualsInput(input))
						return cacheRccVolatilityStop[idx];
			return CacheIndicator<RccVolatilityStop>(new RccVolatilityStop() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccVolatilityStop);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccVolatilityStop RccVolatilityStop(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccVolatilityStop(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccVolatilityStop RccVolatilityStop(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccVolatilityStop(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccVolatilityStop RccVolatilityStop(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccVolatilityStop(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccVolatilityStop RccVolatilityStop(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccVolatilityStop(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
