// RCC Canales de Keltner para NinjaTrader 8.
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
	public class RccKeltnerChannels : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Canales de Keltner";
				Description = "EMA 20 con canales superior e inferior a ±2 ATR para pullbacks y rupturas. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				Multiplier = 2;
				AddPlot(new Stroke(Brushes.Gold, 2), PlotStyle.Line, "Mid");
				AddPlot(Brushes.SteelBlue, "Upper");
				AddPlot(Brushes.SteelBlue, "Lower");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccKeltnerChannelsGuia", "RCC Canales de Keltner\nCampos: Periodo EMA/ATR=20 | Multiplicador ATR=2\nEsperado: EMA 20 con canales superior e inferior a ±2 ATR para pullbacks y rupturas.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			double mid = EMA(Period)[0];
			double offset = ATR(Period)[0] * Multiplier;
			Values[0][0] = mid;
			Values[1][0] = mid + offset;
			Values[2][0] = mid - offset;
		}

		[NinjaScriptProperty]
		[Range(3, int.MaxValue)]
		[Display(Name = "Periodo EMA/ATR", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(0.5, double.MaxValue)]
		[Display(Name = "Multiplicador ATR", Order = 2, GroupName = "Parametros")]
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
		private RccKeltnerChannels[] cacheRccKeltnerChannels;
		public RccKeltnerChannels RccKeltnerChannels(int period, double multiplier, bool mostrarGuia)
		{
			return RccKeltnerChannels(Input, period, multiplier, mostrarGuia);
		}

		public RccKeltnerChannels RccKeltnerChannels(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccKeltnerChannels != null)
				for (int idx = 0; idx < cacheRccKeltnerChannels.Length; idx++)
					if (cacheRccKeltnerChannels[idx] != null && cacheRccKeltnerChannels[idx].Period == period && Math.Abs(cacheRccKeltnerChannels[idx].Multiplier - multiplier) < 1e-9 && cacheRccKeltnerChannels[idx].MostrarGuia == mostrarGuia && cacheRccKeltnerChannels[idx].EqualsInput(input))
						return cacheRccKeltnerChannels[idx];
			return CacheIndicator<RccKeltnerChannels>(new RccKeltnerChannels() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccKeltnerChannels);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccKeltnerChannels RccKeltnerChannels(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccKeltnerChannels(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccKeltnerChannels RccKeltnerChannels(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccKeltnerChannels(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccKeltnerChannels RccKeltnerChannels(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccKeltnerChannels(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccKeltnerChannels RccKeltnerChannels(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccKeltnerChannels(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
