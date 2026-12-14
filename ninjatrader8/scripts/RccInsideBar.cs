// RCC Detector Inside Bar para NinjaTrader 8.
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
	public class RccInsideBar : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Detector Inside Bar";
				Description = "Marca velas contenidas completamente dentro del rango de la vela anterior. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				AddPlot(new Stroke(Brushes.DarkOrange, 3), PlotStyle.Dot, "InsideBar");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccInsideBarGuia", "RCC Detector Inside Bar\nCampos: Sin parametros obligatorios (MostrarGuia=true)\nEsperado: Marca velas contenidas completamente dentro del rango de la vela anterior.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < 1) return;
			if (High[0] <= High[1] && Low[0] >= Low[1]) Values[0][0] = High[0] + TickSize * 3;
		}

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
		private RccInsideBar[] cacheRccInsideBar;
		public RccInsideBar RccInsideBar(bool mostrarGuia)
		{
			return RccInsideBar(Input, mostrarGuia);
		}

		public RccInsideBar RccInsideBar(ISeries<double> input, bool mostrarGuia)
		{
			if (cacheRccInsideBar != null)
				for (int idx = 0; idx < cacheRccInsideBar.Length; idx++)
					if (cacheRccInsideBar[idx] != null && cacheRccInsideBar[idx].MostrarGuia == mostrarGuia && cacheRccInsideBar[idx].EqualsInput(input))
						return cacheRccInsideBar[idx];
			return CacheIndicator<RccInsideBar>(new RccInsideBar() { MostrarGuia = mostrarGuia }, input, ref cacheRccInsideBar);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccInsideBar RccInsideBar(bool mostrarGuia)
		{
			return indicator.RccInsideBar(Input, mostrarGuia);
		}

		public Indicators.RccInsideBar RccInsideBar(ISeries<double> input, bool mostrarGuia)
		{
			return indicator.RccInsideBar(input, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccInsideBar RccInsideBar(bool mostrarGuia)
		{
			return indicator.RccInsideBar(Input, mostrarGuia);
		}

		public Indicators.RccInsideBar RccInsideBar(ISeries<double> input, bool mostrarGuia)
		{
			return indicator.RccInsideBar(input, mostrarGuia);
		}
	}
}
#endregion
