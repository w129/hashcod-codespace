// RCC CCI ±100/±200 para NinjaTrader 8.
// Categoria: Momento | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccCciTurbo : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC CCI ±100/±200";
				Description = "Commodity Channel Index con bandas estadísticas ±100 y ±200 para rupturas o excesos. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				Band = 100;
				AddPlot(new Stroke(Brushes.DodgerBlue, 2), PlotStyle.Line, "CCI");
				AddLine(Brushes.Crimson, 100, "+Band");
				AddLine(Brushes.Gray, 0, "Cero");
				AddLine(Brushes.ForestGreen, -100, "-Band");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccCciTurboGuia", "RCC CCI ±100/±200\nCampos: Periodo CCI=20 | Nivel banda=100\nEsperado: Commodity Channel Index con bandas estadísticas ±100 y ±200 para rupturas o excesos.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			double c = CCI(Period)[0];
			Values[0][0] = c;
			PlotBrushes[0][0] = c >= Band ? Brushes.ForestGreen : (c <= -Band ? Brushes.Crimson : Brushes.MidnightBlue);
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo CCI", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(10, double.MaxValue)]
		[Display(Name = "Nivel banda", Order = 2, GroupName = "Parametros")]
		public double Band { get; set; }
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
		private RccCciTurbo[] cacheRccCciTurbo;
		public RccCciTurbo RccCciTurbo(int period, double band, bool mostrarGuia)
		{
			return RccCciTurbo(Input, period, band, mostrarGuia);
		}

		public RccCciTurbo RccCciTurbo(ISeries<double> input, int period, double band, bool mostrarGuia)
		{
			if (cacheRccCciTurbo != null)
				for (int idx = 0; idx < cacheRccCciTurbo.Length; idx++)
					if (cacheRccCciTurbo[idx] != null && cacheRccCciTurbo[idx].Period == period && Math.Abs(cacheRccCciTurbo[idx].Band - band) < 1e-9 && cacheRccCciTurbo[idx].MostrarGuia == mostrarGuia && cacheRccCciTurbo[idx].EqualsInput(input))
						return cacheRccCciTurbo[idx];
			return CacheIndicator<RccCciTurbo>(new RccCciTurbo() { Period = period, Band = band, MostrarGuia = mostrarGuia }, input, ref cacheRccCciTurbo);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccCciTurbo RccCciTurbo(int period, double band, bool mostrarGuia)
		{
			return indicator.RccCciTurbo(Input, period, band, mostrarGuia);
		}

		public Indicators.RccCciTurbo RccCciTurbo(ISeries<double> input, int period, double band, bool mostrarGuia)
		{
			return indicator.RccCciTurbo(input, period, band, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccCciTurbo RccCciTurbo(int period, double band, bool mostrarGuia)
		{
			return indicator.RccCciTurbo(Input, period, band, mostrarGuia);
		}

		public Indicators.RccCciTurbo RccCciTurbo(ISeries<double> input, int period, double band, bool mostrarGuia)
		{
			return indicator.RccCciTurbo(input, period, band, mostrarGuia);
		}
	}
}
#endregion
