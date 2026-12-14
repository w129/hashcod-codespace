// RCC Punto Medio 1ª Hora para NinjaTrader 8.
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
	public class RccFirstHourMid : Indicator
	{
		private double wH, wL;
		private bool inW, hasW;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Punto Medio 1ª Hora";
				Description = "Dibuja el equilibrio exacto de la primera hora regular (09:30–10:30). No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				StartHHMM = 930;
				EndHHMM = 1030;
				AddPlot(Brushes.DarkOrange, "FirstHourMid");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccFirstHourMidGuia", "RCC Punto Medio 1ª Hora\nCampos: Inicio HHMM=930 | Fin HHMM=1030\nEsperado: Dibuja el equilibrio exacto de la primera hora regular (09:30–10:30).", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			int hhmm = Time[0].Hour * 100 + Time[0].Minute;
			bool inside = hhmm >= StartHHMM && hhmm < EndHHMM;
			if (inside && !inW) { wH = High[0]; wL = Low[0]; hasW = true; }
			else if (inside) { if (High[0] > wH) wH = High[0]; if (Low[0] < wL) wL = Low[0]; }
			inW = inside;
			if (hasW) Values[0][0] = (wH + wL) * 0.5;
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
		private RccFirstHourMid[] cacheRccFirstHourMid;
		public RccFirstHourMid RccFirstHourMid(int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return RccFirstHourMid(Input, startHHMM, endHHMM, mostrarGuia);
		}

		public RccFirstHourMid RccFirstHourMid(ISeries<double> input, int startHHMM, int endHHMM, bool mostrarGuia)
		{
			if (cacheRccFirstHourMid != null)
				for (int idx = 0; idx < cacheRccFirstHourMid.Length; idx++)
					if (cacheRccFirstHourMid[idx] != null && cacheRccFirstHourMid[idx].StartHHMM == startHHMM && cacheRccFirstHourMid[idx].EndHHMM == endHHMM && cacheRccFirstHourMid[idx].MostrarGuia == mostrarGuia && cacheRccFirstHourMid[idx].EqualsInput(input))
						return cacheRccFirstHourMid[idx];
			return CacheIndicator<RccFirstHourMid>(new RccFirstHourMid() { StartHHMM = startHHMM, EndHHMM = endHHMM, MostrarGuia = mostrarGuia }, input, ref cacheRccFirstHourMid);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccFirstHourMid RccFirstHourMid(int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccFirstHourMid(Input, startHHMM, endHHMM, mostrarGuia);
		}

		public Indicators.RccFirstHourMid RccFirstHourMid(ISeries<double> input, int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccFirstHourMid(input, startHHMM, endHHMM, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccFirstHourMid RccFirstHourMid(int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccFirstHourMid(Input, startHHMM, endHHMM, mostrarGuia);
		}

		public Indicators.RccFirstHourMid RccFirstHourMid(ISeries<double> input, int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccFirstHourMid(input, startHHMM, endHHMM, mostrarGuia);
		}
	}
}
#endregion
