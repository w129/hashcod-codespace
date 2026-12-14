// RCC Fuerza de Cuerpo % para NinjaTrader 8.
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
	public class RccBodyRatio : Indicator
	{
		private Series<double> rawBody;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Fuerza de Cuerpo %";
				Description = "Mide el porcentaje de cuerpo real frente al rango total suavizado en 5 barras. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Smooth = 5;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, "Body%");
				AddLine(Brushes.Gray, 50, "50%");
				MostrarGuia = true;
			}
			else if (State == State.DataLoaded)
			{
				rawBody = new Series<double>(this);
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccBodyRatioGuia", "RCC Fuerza de Cuerpo %\nCampos: Suavizado=5\nEsperado: Mide el porcentaje de cuerpo real frente al rango total suavizado en 5 barras.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			double rng = Math.Max(TickSize, High[0] - Low[0]);
			rawBody[0] = (Math.Abs(Close[0] - Open[0]) / rng) * 100.0;
			Values[0][0] = Smooth > 1 ? SMA(rawBody, Smooth)[0] : rawBody[0];
		}

		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Suavizado", Order = 1, GroupName = "Parametros")]
		public int Smooth { get; set; }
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
		private RccBodyRatio[] cacheRccBodyRatio;
		public RccBodyRatio RccBodyRatio(int smooth, bool mostrarGuia)
		{
			return RccBodyRatio(Input, smooth, mostrarGuia);
		}

		public RccBodyRatio RccBodyRatio(ISeries<double> input, int smooth, bool mostrarGuia)
		{
			if (cacheRccBodyRatio != null)
				for (int idx = 0; idx < cacheRccBodyRatio.Length; idx++)
					if (cacheRccBodyRatio[idx] != null && cacheRccBodyRatio[idx].Smooth == smooth && cacheRccBodyRatio[idx].MostrarGuia == mostrarGuia && cacheRccBodyRatio[idx].EqualsInput(input))
						return cacheRccBodyRatio[idx];
			return CacheIndicator<RccBodyRatio>(new RccBodyRatio() { Smooth = smooth, MostrarGuia = mostrarGuia }, input, ref cacheRccBodyRatio);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccBodyRatio RccBodyRatio(int smooth, bool mostrarGuia)
		{
			return indicator.RccBodyRatio(Input, smooth, mostrarGuia);
		}

		public Indicators.RccBodyRatio RccBodyRatio(ISeries<double> input, int smooth, bool mostrarGuia)
		{
			return indicator.RccBodyRatio(input, smooth, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccBodyRatio RccBodyRatio(int smooth, bool mostrarGuia)
		{
			return indicator.RccBodyRatio(Input, smooth, mostrarGuia);
		}

		public Indicators.RccBodyRatio RccBodyRatio(ISeries<double> input, int smooth, bool mostrarGuia)
		{
			return indicator.RccBodyRatio(input, smooth, mostrarGuia);
		}
	}
}
#endregion
