// RCC Ventana Open Drive para NinjaTrader 8.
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
	public class RccOpenDriveWindow : Indicator
	{
		private SolidColorBrush zoneBrush;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Ventana Open Drive";
				Description = "Marca los primeros 30 minutos de apertura regular americana (09:30–10:00). No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				StartHHMM = 930;
				EndHHMM = 1000;
				MostrarGuia = true;
			}
			else if (State == State.DataLoaded)
			{
				zoneBrush = new SolidColorBrush(Color.FromArgb(24, 37, 99, 235));
				zoneBrush.Freeze();
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccOpenDriveWindowGuia", "RCC Ventana Open Drive\nCampos: Inicio HHMM=930 | Fin HHMM=1000\nEsperado: Marca los primeros 30 minutos de apertura regular americana (09:30–10:00).", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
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
		private RccOpenDriveWindow[] cacheRccOpenDriveWindow;
		public RccOpenDriveWindow RccOpenDriveWindow(int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return RccOpenDriveWindow(Input, startHHMM, endHHMM, mostrarGuia);
		}

		public RccOpenDriveWindow RccOpenDriveWindow(ISeries<double> input, int startHHMM, int endHHMM, bool mostrarGuia)
		{
			if (cacheRccOpenDriveWindow != null)
				for (int idx = 0; idx < cacheRccOpenDriveWindow.Length; idx++)
					if (cacheRccOpenDriveWindow[idx] != null && cacheRccOpenDriveWindow[idx].StartHHMM == startHHMM && cacheRccOpenDriveWindow[idx].EndHHMM == endHHMM && cacheRccOpenDriveWindow[idx].MostrarGuia == mostrarGuia && cacheRccOpenDriveWindow[idx].EqualsInput(input))
						return cacheRccOpenDriveWindow[idx];
			return CacheIndicator<RccOpenDriveWindow>(new RccOpenDriveWindow() { StartHHMM = startHHMM, EndHHMM = endHHMM, MostrarGuia = mostrarGuia }, input, ref cacheRccOpenDriveWindow);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccOpenDriveWindow RccOpenDriveWindow(int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccOpenDriveWindow(Input, startHHMM, endHHMM, mostrarGuia);
		}

		public Indicators.RccOpenDriveWindow RccOpenDriveWindow(ISeries<double> input, int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccOpenDriveWindow(input, startHHMM, endHHMM, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccOpenDriveWindow RccOpenDriveWindow(int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccOpenDriveWindow(Input, startHHMM, endHHMM, mostrarGuia);
		}

		public Indicators.RccOpenDriveWindow RccOpenDriveWindow(ISeries<double> input, int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccOpenDriveWindow(input, startHHMM, endHHMM, mostrarGuia);
		}
	}
}
#endregion
