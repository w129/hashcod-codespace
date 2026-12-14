// RCC Rango Sesión Londres para NinjaTrader 8.
// Categoria: Estructura | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccLondonRange : Indicator
	{
		private double rHigh;
		private double rLow;
		private bool inWin;
		private bool hasRange;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Rango Sesión Londres";
				Description = "Registra el máximo y mínimo de la sesión de Londres (03:00–08:00) sobre el gráfico. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				StartHHMM = 300;
				EndHHMM = 800;
				AddPlot(Brushes.RoyalBlue, "Londres High");
				AddPlot(Brushes.DarkOrange, "Londres Low");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccLondonRangeGuia", "RCC Rango Sesión Londres\nCampos: Inicio HHMM=300 | Fin HHMM=800\nEsperado: Registra el máximo y mínimo de la sesión de Londres (03:00–08:00) sobre el gráfico.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			int hhmm = Time[0].Hour * 100 + Time[0].Minute;
			bool inside = StartHHMM < EndHHMM ? (hhmm >= StartHHMM && hhmm < EndHHMM) : (hhmm >= StartHHMM || hhmm < EndHHMM);
			if (inside && !inWin) { rHigh = High[0]; rLow = Low[0]; hasRange = true; }
			else if (inside) { if (High[0] > rHigh) rHigh = High[0]; if (Low[0] < rLow) rLow = Low[0]; }
			inWin = inside;
			if (!hasRange) return;
			Values[0][0] = rHigh;
			Values[1][0] = rLow;
		}

		[NinjaScriptProperty]
		[Range(0, int.MaxValue)]
		[Display(Name = "Inicio HHMM", Order = 1, GroupName = "Parametros")]
		public int StartHHMM { get; set; }
		[NinjaScriptProperty]
		[Range(0, int.MaxValue)]
		[Display(Name = "Fin HHMM", Order = 2, GroupName = "Parametros")]
		public int EndHHMM { get; set; }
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
		private RccLondonRange[] cacheRccLondonRange;
		public RccLondonRange RccLondonRange(int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return RccLondonRange(Input, startHHMM, endHHMM, mostrarGuia);
		}

		public RccLondonRange RccLondonRange(ISeries<double> input, int startHHMM, int endHHMM, bool mostrarGuia)
		{
			if (cacheRccLondonRange != null)
				for (int idx = 0; idx < cacheRccLondonRange.Length; idx++)
					if (cacheRccLondonRange[idx] != null && cacheRccLondonRange[idx].StartHHMM == startHHMM && cacheRccLondonRange[idx].EndHHMM == endHHMM && cacheRccLondonRange[idx].MostrarGuia == mostrarGuia && cacheRccLondonRange[idx].EqualsInput(input))
						return cacheRccLondonRange[idx];
			return CacheIndicator<RccLondonRange>(new RccLondonRange() { StartHHMM = startHHMM, EndHHMM = endHHMM, MostrarGuia = mostrarGuia }, input, ref cacheRccLondonRange);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccLondonRange RccLondonRange(int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccLondonRange(Input, startHHMM, endHHMM, mostrarGuia);
		}

		public Indicators.RccLondonRange RccLondonRange(ISeries<double> input, int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccLondonRange(input, startHHMM, endHHMM, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccLondonRange RccLondonRange(int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccLondonRange(Input, startHHMM, endHHMM, mostrarGuia);
		}

		public Indicators.RccLondonRange RccLondonRange(ISeries<double> input, int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccLondonRange(input, startHHMM, endHHMM, mostrarGuia);
		}
	}
}
#endregion
