// RCC Rango por Día Semana para NinjaTrader 8.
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
	public class RccDayOfWeekStats : Indicator
	{
		private double sHigh, sLow;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Rango por Día Semana";
				Description = "Muestra en pantalla el rango acumulado del día junto al día de la semana activo. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccDayOfWeekStatsGuia", "RCC Rango por Día Semana\nCampos: Sin parametros obligatorios (MostrarGuia=true)\nEsperado: Muestra en pantalla el rango acumulado del día junto al día de la semana activo.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (Bars.IsFirstBarOfSession || CurrentBar == 0) { sHigh = High[0]; sLow = Low[0]; }
			else { if (High[0] > sHigh) sHigh = High[0]; if (Low[0] < sLow) sLow = Low[0]; }
			string txt = string.Format(CultureInfo.InvariantCulture, "{0} | Rango hoy: {1:0.00} pts", Time[0].DayOfWeek, sHigh - sLow);
			Draw.TextFixed(this, "RccDayOfWeekStats", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.Black, Brushes.White, 96);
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
		private RccDayOfWeekStats[] cacheRccDayOfWeekStats;
		public RccDayOfWeekStats RccDayOfWeekStats(bool mostrarGuia)
		{
			return RccDayOfWeekStats(Input, mostrarGuia);
		}

		public RccDayOfWeekStats RccDayOfWeekStats(ISeries<double> input, bool mostrarGuia)
		{
			if (cacheRccDayOfWeekStats != null)
				for (int idx = 0; idx < cacheRccDayOfWeekStats.Length; idx++)
					if (cacheRccDayOfWeekStats[idx] != null && cacheRccDayOfWeekStats[idx].MostrarGuia == mostrarGuia && cacheRccDayOfWeekStats[idx].EqualsInput(input))
						return cacheRccDayOfWeekStats[idx];
			return CacheIndicator<RccDayOfWeekStats>(new RccDayOfWeekStats() { MostrarGuia = mostrarGuia }, input, ref cacheRccDayOfWeekStats);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccDayOfWeekStats RccDayOfWeekStats(bool mostrarGuia)
		{
			return indicator.RccDayOfWeekStats(Input, mostrarGuia);
		}

		public Indicators.RccDayOfWeekStats RccDayOfWeekStats(ISeries<double> input, bool mostrarGuia)
		{
			return indicator.RccDayOfWeekStats(input, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccDayOfWeekStats RccDayOfWeekStats(bool mostrarGuia)
		{
			return indicator.RccDayOfWeekStats(Input, mostrarGuia);
		}

		public Indicators.RccDayOfWeekStats RccDayOfWeekStats(ISeries<double> input, bool mostrarGuia)
		{
			return indicator.RccDayOfWeekStats(input, mostrarGuia);
		}
	}
}
#endregion
