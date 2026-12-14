// RCC Power Hour RTH para NinjaTrader 8.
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
	public class RccPowerHour : Indicator
	{
		private SolidColorBrush zoneBrush;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Power Hour RTH";
				Description = "Resalta la última hora de sesión regular americana (15:00–16:00) de alta liquidez. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				StartHHMM = 1500;
				EndHHMM = 1600;
			}
			else if (State == State.DataLoaded)
			{
				zoneBrush = new SolidColorBrush(Color.FromArgb(24, 37, 99, 235));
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
		private RccPowerHour[] cacheRccPowerHour;
		public RccPowerHour RccPowerHour(int startHHMM, int endHHMM)
		{
			return RccPowerHour(Input, startHHMM, endHHMM);
		}

		public RccPowerHour RccPowerHour(ISeries<double> input, int startHHMM, int endHHMM)
		{
			if (cacheRccPowerHour != null)
				for (int idx = 0; idx < cacheRccPowerHour.Length; idx++)
					if (cacheRccPowerHour[idx] != null && cacheRccPowerHour[idx].StartHHMM == startHHMM && cacheRccPowerHour[idx].EndHHMM == endHHMM && cacheRccPowerHour[idx].EqualsInput(input))
						return cacheRccPowerHour[idx];
			return CacheIndicator<RccPowerHour>(new RccPowerHour() { StartHHMM = startHHMM, EndHHMM = endHHMM }, input, ref cacheRccPowerHour);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccPowerHour RccPowerHour(int startHHMM, int endHHMM)
		{
			return indicator.RccPowerHour(Input, startHHMM, endHHMM);
		}

		public Indicators.RccPowerHour RccPowerHour(ISeries<double> input, int startHHMM, int endHHMM)
		{
			return indicator.RccPowerHour(input, startHHMM, endHHMM);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccPowerHour RccPowerHour(int startHHMM, int endHHMM)
		{
			return indicator.RccPowerHour(Input, startHHMM, endHHMM);
		}

		public Indicators.RccPowerHour RccPowerHour(ISeries<double> input, int startHHMM, int endHHMM)
		{
			return indicator.RccPowerHour(input, startHHMM, endHHMM);
		}
	}
}
#endregion
