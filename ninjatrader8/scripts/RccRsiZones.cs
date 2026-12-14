// RCC RSI Zonas 70/30 para NinjaTrader 8.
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
	public class RccRsiZones : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC RSI Zonas 70/30";
				Description = "RSI clásico con zonas de sobrecompra (70), sobreventa (30) y línea media de sesgo en 50. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 14;
				Overbought = 70;
				Oversold = 30;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, "RSI");
				AddLine(Brushes.Crimson, 70, "Sobrecompra");
				AddLine(Brushes.Gray, 50, "Medio");
				AddLine(Brushes.ForestGreen, 30, "Sobreventa");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccRsiZonesGuia", "RCC RSI Zonas 70/30\nCampos: Periodo RSI=14 | Sobrecompra=70 | Sobreventa=30\nEsperado: RSI clásico con zonas de sobrecompra (70), sobreventa (30) y línea media de sesgo en 50.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			double val = RSI(Period, 3)[0];
			Values[0][0] = val;
			PlotBrushes[0][0] = val >= Overbought ? Brushes.Crimson : (val <= Oversold ? Brushes.ForestGreen : Brushes.RoyalBlue);
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo RSI", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(50, double.MaxValue)]
		[Display(Name = "Sobrecompra", Order = 2, GroupName = "Parametros")]
		public double Overbought { get; set; }
		[NinjaScriptProperty]
		[Range(1, double.MaxValue)]
		[Display(Name = "Sobreventa", Order = 3, GroupName = "Parametros")]
		public double Oversold { get; set; }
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
		private RccRsiZones[] cacheRccRsiZones;
		public RccRsiZones RccRsiZones(int period, double overbought, double oversold, bool mostrarGuia)
		{
			return RccRsiZones(Input, period, overbought, oversold, mostrarGuia);
		}

		public RccRsiZones RccRsiZones(ISeries<double> input, int period, double overbought, double oversold, bool mostrarGuia)
		{
			if (cacheRccRsiZones != null)
				for (int idx = 0; idx < cacheRccRsiZones.Length; idx++)
					if (cacheRccRsiZones[idx] != null && cacheRccRsiZones[idx].Period == period && Math.Abs(cacheRccRsiZones[idx].Overbought - overbought) < 1e-9 && Math.Abs(cacheRccRsiZones[idx].Oversold - oversold) < 1e-9 && cacheRccRsiZones[idx].MostrarGuia == mostrarGuia && cacheRccRsiZones[idx].EqualsInput(input))
						return cacheRccRsiZones[idx];
			return CacheIndicator<RccRsiZones>(new RccRsiZones() { Period = period, Overbought = overbought, Oversold = oversold, MostrarGuia = mostrarGuia }, input, ref cacheRccRsiZones);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccRsiZones RccRsiZones(int period, double overbought, double oversold, bool mostrarGuia)
		{
			return indicator.RccRsiZones(Input, period, overbought, oversold, mostrarGuia);
		}

		public Indicators.RccRsiZones RccRsiZones(ISeries<double> input, int period, double overbought, double oversold, bool mostrarGuia)
		{
			return indicator.RccRsiZones(input, period, overbought, oversold, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccRsiZones RccRsiZones(int period, double overbought, double oversold, bool mostrarGuia)
		{
			return indicator.RccRsiZones(Input, period, overbought, oversold, mostrarGuia);
		}

		public Indicators.RccRsiZones RccRsiZones(ISeries<double> input, int period, double overbought, double oversold, bool mostrarGuia)
		{
			return indicator.RccRsiZones(input, period, overbought, oversold, mostrarGuia);
		}
	}
}
#endregion
