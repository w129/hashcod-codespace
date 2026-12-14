// RCC Rango Horario para NinjaTrader 8.
// Categoria: Sesiones | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccHourlyRange : Indicator
	{
		private int curHour = -1;
		private double hHigh, hLow;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Rango Horario";
				Description = "Mide el rango de la hora actual en puntos comparado con la hora anterior. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, "HourlyRange");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccHourlyRangeGuia", "RCC Rango Horario\nCampos: Sin parametros obligatorios (MostrarGuia=true)\nEsperado: Mide el rango de la hora actual en puntos comparado con la hora anterior.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (Time[0].Hour != curHour) { curHour = Time[0].Hour; hHigh = High[0]; hLow = Low[0]; }
			else { if (High[0] > hHigh) hHigh = High[0]; if (Low[0] < hLow) hLow = Low[0]; }
			Values[0][0] = hHigh - hLow;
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
		private RccHourlyRange[] cacheRccHourlyRange;
		public RccHourlyRange RccHourlyRange(bool mostrarGuia)
		{
			return RccHourlyRange(Input, mostrarGuia);
		}

		public RccHourlyRange RccHourlyRange(ISeries<double> input, bool mostrarGuia)
		{
			if (cacheRccHourlyRange != null)
				for (int idx = 0; idx < cacheRccHourlyRange.Length; idx++)
					if (cacheRccHourlyRange[idx] != null && cacheRccHourlyRange[idx].MostrarGuia == mostrarGuia && cacheRccHourlyRange[idx].EqualsInput(input))
						return cacheRccHourlyRange[idx];
			return CacheIndicator<RccHourlyRange>(new RccHourlyRange() { MostrarGuia = mostrarGuia }, input, ref cacheRccHourlyRange);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccHourlyRange RccHourlyRange(bool mostrarGuia)
		{
			return indicator.RccHourlyRange(Input, mostrarGuia);
		}

		public Indicators.RccHourlyRange RccHourlyRange(ISeries<double> input, bool mostrarGuia)
		{
			return indicator.RccHourlyRange(input, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccHourlyRange RccHourlyRange(bool mostrarGuia)
		{
			return indicator.RccHourlyRange(Input, mostrarGuia);
		}

		public Indicators.RccHourlyRange RccHourlyRange(ISeries<double> input, bool mostrarGuia)
		{
			return indicator.RccHourlyRange(input, mostrarGuia);
		}
	}
}
#endregion
