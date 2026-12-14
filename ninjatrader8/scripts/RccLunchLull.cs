// RCC Pausa de Mediodía para NinjaTrader 8.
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
	public class RccLunchLull : Indicator
	{
		private SolidColorBrush zoneBrush;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Pausa de Mediodía";
				Description = "Advierte visualmente la franja de baja liquidez del almuerzo NY (12:00–13:30). No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				StartHHMM = 1200;
				EndHHMM = 1330;
			}
			else if (State == State.DataLoaded)
			{
				zoneBrush = new SolidColorBrush(Color.FromArgb(28, 220, 38, 38));
				zoneBrush.Freeze();
			}
		}

		protected override void OnBarUpdate()
		{
			int hhmm = Time[0].Hour * 100 + Time[0].Minute;
			if (hhmm >= StartHHMM && hhmm <= EndHHMM)
				BackBrush = zoneBrush;
		}

		[NinjaScriptProperty]
		[Range(0, int.MaxValue)]
		[Display(Name = "Inicio HHMM", Order = 1, GroupName = "Parametros")]
		public int StartHHMM { get; set; }
		[NinjaScriptProperty]
		[Range(0, int.MaxValue)]
		[Display(Name = "Fin HHMM", Order = 2, GroupName = "Parametros")]
		public int EndHHMM { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccLunchLull[] cacheRccLunchLull;
		public RccLunchLull RccLunchLull(int startHHMM, int endHHMM)
		{
			return RccLunchLull(Input, startHHMM, endHHMM);
		}

		public RccLunchLull RccLunchLull(ISeries<double> input, int startHHMM, int endHHMM)
		{
			if (cacheRccLunchLull != null)
				for (int idx = 0; idx < cacheRccLunchLull.Length; idx++)
					if (cacheRccLunchLull[idx] != null && cacheRccLunchLull[idx].StartHHMM == startHHMM && cacheRccLunchLull[idx].EndHHMM == endHHMM && cacheRccLunchLull[idx].EqualsInput(input))
						return cacheRccLunchLull[idx];
			return CacheIndicator<RccLunchLull>(new RccLunchLull() { StartHHMM = startHHMM, EndHHMM = endHHMM }, input, ref cacheRccLunchLull);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccLunchLull RccLunchLull(int startHHMM, int endHHMM)
		{
			return indicator.RccLunchLull(Input, startHHMM, endHHMM);
		}

		public Indicators.RccLunchLull RccLunchLull(ISeries<double> input, int startHHMM, int endHHMM)
		{
			return indicator.RccLunchLull(input, startHHMM, endHHMM);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccLunchLull RccLunchLull(int startHHMM, int endHHMM)
		{
			return indicator.RccLunchLull(Input, startHHMM, endHHMM);
		}

		public Indicators.RccLunchLull RccLunchLull(ISeries<double> input, int startHHMM, int endHHMM)
		{
			return indicator.RccLunchLull(input, startHHMM, endHHMM);
		}
	}
}
#endregion
