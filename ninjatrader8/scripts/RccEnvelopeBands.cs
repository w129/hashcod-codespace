// RCC Bandas Envelope % para NinjaTrader 8.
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
	public class RccEnvelopeBands : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Bandas Envelope %";
				Description = "Bandas porcentuales fijas alrededor de la SMA 20 para detectar estiramientos extremos. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				Percent = 1;
				AddPlot(new Stroke(Brushes.Gold, 2), PlotStyle.Line, "SMA");
				AddPlot(Brushes.SteelBlue, "Upper");
				AddPlot(Brushes.SteelBlue, "Lower");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccEnvelopeBandsGuia", "RCC Bandas Envelope %\nCampos: Periodo SMA=20 | Porcentaje %=1\nEsperado: Bandas porcentuales fijas alrededor de la SMA 20 para detectar estiramientos extremos.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			double m = SMA(Period)[0];
			double d = m * (Percent / 100.0);
			Values[0][0] = m;
			Values[1][0] = m + d;
			Values[2][0] = m - d;
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo SMA", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(0.05, double.MaxValue)]
		[Display(Name = "Porcentaje %", Order = 2, GroupName = "Parametros")]
		public double Percent { get; set; }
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
		private RccEnvelopeBands[] cacheRccEnvelopeBands;
		public RccEnvelopeBands RccEnvelopeBands(int period, double percent, bool mostrarGuia)
		{
			return RccEnvelopeBands(Input, period, percent, mostrarGuia);
		}

		public RccEnvelopeBands RccEnvelopeBands(ISeries<double> input, int period, double percent, bool mostrarGuia)
		{
			if (cacheRccEnvelopeBands != null)
				for (int idx = 0; idx < cacheRccEnvelopeBands.Length; idx++)
					if (cacheRccEnvelopeBands[idx] != null && cacheRccEnvelopeBands[idx].Period == period && Math.Abs(cacheRccEnvelopeBands[idx].Percent - percent) < 1e-9 && cacheRccEnvelopeBands[idx].MostrarGuia == mostrarGuia && cacheRccEnvelopeBands[idx].EqualsInput(input))
						return cacheRccEnvelopeBands[idx];
			return CacheIndicator<RccEnvelopeBands>(new RccEnvelopeBands() { Period = period, Percent = percent, MostrarGuia = mostrarGuia }, input, ref cacheRccEnvelopeBands);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccEnvelopeBands RccEnvelopeBands(int period, double percent, bool mostrarGuia)
		{
			return indicator.RccEnvelopeBands(Input, period, percent, mostrarGuia);
		}

		public Indicators.RccEnvelopeBands RccEnvelopeBands(ISeries<double> input, int period, double percent, bool mostrarGuia)
		{
			return indicator.RccEnvelopeBands(input, period, percent, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccEnvelopeBands RccEnvelopeBands(int period, double percent, bool mostrarGuia)
		{
			return indicator.RccEnvelopeBands(Input, period, percent, mostrarGuia);
		}

		public Indicators.RccEnvelopeBands RccEnvelopeBands(ISeries<double> input, int period, double percent, bool mostrarGuia)
		{
			return indicator.RccEnvelopeBands(input, period, percent, mostrarGuia);
		}
	}
}
#endregion
