// RCC Ventana Settlement para NinjaTrader 8.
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
	public class RccRolloverWindow : Indicator
	{
		private SolidColorBrush zoneBrush;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Ventana Settlement";
				Description = "Marca el bloque de liquidación y rollover diario de futuros (16:50–17:05). No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				StartHHMM = 1650;
				EndHHMM = 1705;
				MostrarGuia = true;
			}
			else if (State == State.DataLoaded)
			{
				zoneBrush = new SolidColorBrush(Color.FromArgb(28, 220, 38, 38));
				zoneBrush.Freeze();
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccRolloverWindowGuia", "RCC Ventana Settlement\nCampos: Inicio HHMM=1650 | Fin HHMM=1705\nEsperado: Marca el bloque de liquidación y rollover diario de futuros (16:50–17:05).", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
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
		private RccRolloverWindow[] cacheRccRolloverWindow;
		public RccRolloverWindow RccRolloverWindow(int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return RccRolloverWindow(Input, startHHMM, endHHMM, mostrarGuia);
		}

		public RccRolloverWindow RccRolloverWindow(ISeries<double> input, int startHHMM, int endHHMM, bool mostrarGuia)
		{
			if (cacheRccRolloverWindow != null)
				for (int idx = 0; idx < cacheRccRolloverWindow.Length; idx++)
					if (cacheRccRolloverWindow[idx] != null && cacheRccRolloverWindow[idx].StartHHMM == startHHMM && cacheRccRolloverWindow[idx].EndHHMM == endHHMM && cacheRccRolloverWindow[idx].MostrarGuia == mostrarGuia && cacheRccRolloverWindow[idx].EqualsInput(input))
						return cacheRccRolloverWindow[idx];
			return CacheIndicator<RccRolloverWindow>(new RccRolloverWindow() { StartHHMM = startHHMM, EndHHMM = endHHMM, MostrarGuia = mostrarGuia }, input, ref cacheRccRolloverWindow);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccRolloverWindow RccRolloverWindow(int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccRolloverWindow(Input, startHHMM, endHHMM, mostrarGuia);
		}

		public Indicators.RccRolloverWindow RccRolloverWindow(ISeries<double> input, int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccRolloverWindow(input, startHHMM, endHHMM, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccRolloverWindow RccRolloverWindow(int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccRolloverWindow(Input, startHHMM, endHHMM, mostrarGuia);
		}

		public Indicators.RccRolloverWindow RccRolloverWindow(ISeries<double> input, int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccRolloverWindow(input, startHHMM, endHHMM, mostrarGuia);
		}
	}
}
#endregion
