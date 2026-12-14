// RCC Máximo/Mínimo Globex para NinjaTrader 8.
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
	public class RccOvernightHighLow : Indicator
	{
		private double wH, wL;
		private bool inW, hasW;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Máximo/Mínimo Globex";
				Description = "Dibuja el máximo y mínimo de la sesión nocturna Globex (18:00–09:30). No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				StartHHMM = 1800;
				EndHHMM = 930;
				AddPlot(Brushes.ForestGreen, "WindowHigh");
				AddPlot(Brushes.Crimson, "WindowLow");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccOvernightHighLowGuia", "RCC Máximo/Mínimo Globex\nCampos: Inicio HHMM=1800 | Fin HHMM=930\nEsperado: Dibuja el máximo y mínimo de la sesión nocturna Globex (18:00–09:30).", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			int hhmm = Time[0].Hour * 100 + Time[0].Minute;
			bool inside = StartHHMM < EndHHMM ? (hhmm >= StartHHMM && hhmm < EndHHMM) : (hhmm >= StartHHMM || hhmm < EndHHMM);
			if (inside && !inW) { wH = High[0]; wL = Low[0]; hasW = true; }
			else if (inside) { if (High[0] > wH) wH = High[0]; if (Low[0] < wL) wL = Low[0]; }
			inW = inside;
			if (!hasW) return;
			Values[0][0] = wH;
			Values[1][0] = wL;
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
		private RccOvernightHighLow[] cacheRccOvernightHighLow;
		public RccOvernightHighLow RccOvernightHighLow(int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return RccOvernightHighLow(Input, startHHMM, endHHMM, mostrarGuia);
		}

		public RccOvernightHighLow RccOvernightHighLow(ISeries<double> input, int startHHMM, int endHHMM, bool mostrarGuia)
		{
			if (cacheRccOvernightHighLow != null)
				for (int idx = 0; idx < cacheRccOvernightHighLow.Length; idx++)
					if (cacheRccOvernightHighLow[idx] != null && cacheRccOvernightHighLow[idx].StartHHMM == startHHMM && cacheRccOvernightHighLow[idx].EndHHMM == endHHMM && cacheRccOvernightHighLow[idx].MostrarGuia == mostrarGuia && cacheRccOvernightHighLow[idx].EqualsInput(input))
						return cacheRccOvernightHighLow[idx];
			return CacheIndicator<RccOvernightHighLow>(new RccOvernightHighLow() { StartHHMM = startHHMM, EndHHMM = endHHMM, MostrarGuia = mostrarGuia }, input, ref cacheRccOvernightHighLow);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccOvernightHighLow RccOvernightHighLow(int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccOvernightHighLow(Input, startHHMM, endHHMM, mostrarGuia);
		}

		public Indicators.RccOvernightHighLow RccOvernightHighLow(ISeries<double> input, int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccOvernightHighLow(input, startHHMM, endHHMM, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccOvernightHighLow RccOvernightHighLow(int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccOvernightHighLow(Input, startHHMM, endHHMM, mostrarGuia);
		}

		public Indicators.RccOvernightHighLow RccOvernightHighLow(ISeries<double> input, int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccOvernightHighLow(input, startHHMM, endHHMM, mostrarGuia);
		}
	}
}
#endregion
