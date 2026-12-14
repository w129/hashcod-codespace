// RCC Bandas Reversión ±2σ para NinjaTrader 8.
// Categoria: Estadística | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccMeanReversionBand : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Bandas Reversión ±2σ";
				Description = "Canal de media móvil con umbrales exactos de entrada y salida por Z-Score. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				Multiplier = 2;
				AddPlot(new Stroke(Brushes.Gold, 2), PlotStyle.Line, "Mean");
				AddPlot(Brushes.Crimson, "SellZone");
				AddPlot(Brushes.ForestGreen, "BuyZone");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccMeanReversionBandGuia", "RCC Bandas Reversión ±2σ\nCampos: Periodo=20 | Multiplicador / Umbral=2\nEsperado: Canal de media móvil con umbrales exactos de entrada y salida por Z-Score.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			double m = SMA(Period)[0];
			double s = StdDev(Period)[0] * Multiplier;
			Values[0][0] = m;
			Values[1][0] = m + s;
			Values[2][0] = m - s;
		}

		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Periodo", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(0, double.MaxValue)]
		[Display(Name = "Multiplicador / Umbral", Order = 2, GroupName = "Parametros")]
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
		private RccMeanReversionBand[] cacheRccMeanReversionBand;
		public RccMeanReversionBand RccMeanReversionBand(int period, double multiplier, bool mostrarGuia)
		{
			return RccMeanReversionBand(Input, period, multiplier, mostrarGuia);
		}

		public RccMeanReversionBand RccMeanReversionBand(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccMeanReversionBand != null)
				for (int idx = 0; idx < cacheRccMeanReversionBand.Length; idx++)
					if (cacheRccMeanReversionBand[idx] != null && cacheRccMeanReversionBand[idx].Period == period && Math.Abs(cacheRccMeanReversionBand[idx].Multiplier - multiplier) < 1e-9 && cacheRccMeanReversionBand[idx].MostrarGuia == mostrarGuia && cacheRccMeanReversionBand[idx].EqualsInput(input))
						return cacheRccMeanReversionBand[idx];
			return CacheIndicator<RccMeanReversionBand>(new RccMeanReversionBand() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccMeanReversionBand);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccMeanReversionBand RccMeanReversionBand(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccMeanReversionBand(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccMeanReversionBand RccMeanReversionBand(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccMeanReversionBand(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccMeanReversionBand RccMeanReversionBand(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccMeanReversionBand(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccMeanReversionBand RccMeanReversionBand(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccMeanReversionBand(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
