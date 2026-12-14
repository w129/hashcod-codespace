// RCC Ancho de Bollinger para NinjaTrader 8.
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
	public class RccBollingerWidth : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Ancho de Bollinger";
				Description = "Mide la compresión porcentual de las Bandas de Bollinger para anticipar explosiones. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				Multiplier = 2;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, "BBWidth%");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccBollingerWidthGuia", "RCC Ancho de Bollinger\nCampos: Periodo=20 | Desviaciones=2\nEsperado: Mide la compresión porcentual de las Bandas de Bollinger para anticipar explosiones.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			var bb = Bollinger(Multiplier, Period);
			double mid = Math.Max(1e-9, Math.Abs(bb.Middle[0]));
			Values[0][0] = ((bb.Upper[0] - bb.Lower[0]) / mid) * 100.0;
		}

		[NinjaScriptProperty]
		[Range(3, int.MaxValue)]
		[Display(Name = "Periodo", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(0.5, double.MaxValue)]
		[Display(Name = "Desviaciones", Order = 2, GroupName = "Parametros")]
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
		private RccBollingerWidth[] cacheRccBollingerWidth;
		public RccBollingerWidth RccBollingerWidth(int period, double multiplier, bool mostrarGuia)
		{
			return RccBollingerWidth(Input, period, multiplier, mostrarGuia);
		}

		public RccBollingerWidth RccBollingerWidth(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccBollingerWidth != null)
				for (int idx = 0; idx < cacheRccBollingerWidth.Length; idx++)
					if (cacheRccBollingerWidth[idx] != null && cacheRccBollingerWidth[idx].Period == period && Math.Abs(cacheRccBollingerWidth[idx].Multiplier - multiplier) < 1e-9 && cacheRccBollingerWidth[idx].MostrarGuia == mostrarGuia && cacheRccBollingerWidth[idx].EqualsInput(input))
						return cacheRccBollingerWidth[idx];
			return CacheIndicator<RccBollingerWidth>(new RccBollingerWidth() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccBollingerWidth);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccBollingerWidth RccBollingerWidth(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccBollingerWidth(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccBollingerWidth RccBollingerWidth(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccBollingerWidth(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccBollingerWidth RccBollingerWidth(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccBollingerWidth(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccBollingerWidth RccBollingerWidth(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccBollingerWidth(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
