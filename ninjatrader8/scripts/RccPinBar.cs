// RCC Detector Pin Bar para NinjaTrader 8.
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
	public class RccPinBar : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Detector Pin Bar";
				Description = "Identifica martillos y estrellas fugaces con mecha dominante superior a 2.2x el cuerpo. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				WickRatio = 2.2;
				AddPlot(new Stroke(Brushes.ForestGreen, 3), PlotStyle.TriangleUp, "PinBull");
				AddPlot(new Stroke(Brushes.Crimson, 3), PlotStyle.TriangleDown, "PinBear");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccPinBarGuia", "RCC Detector Pin Bar\nCampos: Ratio mecha/cuerpo=2.2\nEsperado: Identifica martillos y estrellas fugaces con mecha dominante superior a 2.2x el cuerpo.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			double body = Math.Max(TickSize, Math.Abs(Close[0] - Open[0]));
			double upper = High[0] - Math.Max(Open[0], Close[0]);
			double lower = Math.Min(Open[0], Close[0]) - Low[0];
			if (lower >= body * WickRatio && upper <= body) Values[0][0] = Low[0] - TickSize * 3;
			else if (upper >= body * WickRatio && lower <= body) Values[1][0] = High[0] + TickSize * 3;
		}

		[NinjaScriptProperty]
		[Range(1.2, double.MaxValue)]
		[Display(Name = "Ratio mecha/cuerpo", Order = 1, GroupName = "Parametros")]
		public double WickRatio { get; set; }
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
		private RccPinBar[] cacheRccPinBar;
		public RccPinBar RccPinBar(double wickRatio, bool mostrarGuia)
		{
			return RccPinBar(Input, wickRatio, mostrarGuia);
		}

		public RccPinBar RccPinBar(ISeries<double> input, double wickRatio, bool mostrarGuia)
		{
			if (cacheRccPinBar != null)
				for (int idx = 0; idx < cacheRccPinBar.Length; idx++)
					if (cacheRccPinBar[idx] != null && Math.Abs(cacheRccPinBar[idx].WickRatio - wickRatio) < 1e-9 && cacheRccPinBar[idx].MostrarGuia == mostrarGuia && cacheRccPinBar[idx].EqualsInput(input))
						return cacheRccPinBar[idx];
			return CacheIndicator<RccPinBar>(new RccPinBar() { WickRatio = wickRatio, MostrarGuia = mostrarGuia }, input, ref cacheRccPinBar);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccPinBar RccPinBar(double wickRatio, bool mostrarGuia)
		{
			return indicator.RccPinBar(Input, wickRatio, mostrarGuia);
		}

		public Indicators.RccPinBar RccPinBar(ISeries<double> input, double wickRatio, bool mostrarGuia)
		{
			return indicator.RccPinBar(input, wickRatio, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccPinBar RccPinBar(double wickRatio, bool mostrarGuia)
		{
			return indicator.RccPinBar(Input, wickRatio, mostrarGuia);
		}

		public Indicators.RccPinBar RccPinBar(ISeries<double> input, double wickRatio, bool mostrarGuia)
		{
			return indicator.RccPinBar(input, wickRatio, mostrarGuia);
		}
	}
}
#endregion
