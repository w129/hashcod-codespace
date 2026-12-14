// RCC Expansión de Rango para NinjaTrader 8.
// Categoria: Volatilidad | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccRangeExpansion : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Expansión de Rango";
				Description = "Ratio entre el rango de la barra actual y el rango medio de 20 barras. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				Multiplier = 1.5;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, "RangeRatio");
				AddLine(Brushes.DarkOrange, 1.5, "Expansion");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccRangeExpansionGuia", "RCC Expansión de Rango\nCampos: Media de rango=20 | Multiplicador=1.5\nEsperado: Ratio entre el rango de la barra actual y el rango medio de 20 barras.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			double sum = 0.0;
			for (int i = 1; i <= Period; i++) sum += (High[i] - Low[i]);
			double avg = Math.Max(TickSize, sum / Period);
			double ratio = (High[0] - Low[0]) / avg;
			Values[0][0] = ratio;
			PlotBrushes[0][0] = ratio >= Multiplier ? Brushes.DarkOrange : Brushes.SteelBlue;
		}

		[NinjaScriptProperty]
		[Range(3, int.MaxValue)]
		[Display(Name = "Media de rango", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(1.0, double.MaxValue)]
		[Display(Name = "Multiplicador", Order = 2, GroupName = "Parametros")]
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
		private RccRangeExpansion[] cacheRccRangeExpansion;
		public RccRangeExpansion RccRangeExpansion(int period, double multiplier, bool mostrarGuia)
		{
			return RccRangeExpansion(Input, period, multiplier, mostrarGuia);
		}

		public RccRangeExpansion RccRangeExpansion(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccRangeExpansion != null)
				for (int idx = 0; idx < cacheRccRangeExpansion.Length; idx++)
					if (cacheRccRangeExpansion[idx] != null && cacheRccRangeExpansion[idx].Period == period && Math.Abs(cacheRccRangeExpansion[idx].Multiplier - multiplier) < 1e-9 && cacheRccRangeExpansion[idx].MostrarGuia == mostrarGuia && cacheRccRangeExpansion[idx].EqualsInput(input))
						return cacheRccRangeExpansion[idx];
			return CacheIndicator<RccRangeExpansion>(new RccRangeExpansion() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccRangeExpansion);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccRangeExpansion RccRangeExpansion(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccRangeExpansion(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccRangeExpansion RccRangeExpansion(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccRangeExpansion(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccRangeExpansion RccRangeExpansion(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccRangeExpansion(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccRangeExpansion RccRangeExpansion(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccRangeExpansion(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
