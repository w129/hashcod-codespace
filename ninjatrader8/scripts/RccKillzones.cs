// RCC Killzones NY / Londres para NinjaTrader 8.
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
	public class RccKillzones : Indicator
	{
		private SolidColorBrush nyBrush;
		private SolidColorBrush londonBrush;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Killzones NY / Londres";
				Description = "Resalta con fondo sutil las ventanas institucionales de Londres (02–05) y NY (08–11). No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				StartHHMM = 800;
				EndHHMM = 1100;
				MostrarGuia = true;
			}
			else if (State == State.DataLoaded)
			{
				nyBrush = new SolidColorBrush(Color.FromArgb(24, 22, 163, 74));
				nyBrush.Freeze();
				londonBrush = new SolidColorBrush(Color.FromArgb(24, 37, 99, 235));
				londonBrush.Freeze();
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccKillzonesGuia", "RCC Killzones NY / Londres\nCampos: Inicio NY HHMM=800 | Fin NY HHMM=1100\nEsperado: Resalta con fondo sutil las ventanas institucionales de Londres (02–05) y NY (08–11).", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			int hhmm = Time[0].Hour * 100 + Time[0].Minute;
			bool london = hhmm >= 200 && hhmm <= 500;
			bool ny = hhmm >= StartHHMM && hhmm <= EndHHMM;
			if (ny) BackBrush = nyBrush;
			else if (london) BackBrush = londonBrush;
		}

		[NinjaScriptProperty]
		[Range(0, int.MaxValue)]
		[Display(Name = "Inicio NY HHMM", Order = 1, GroupName = "Parametros")]
		public int StartHHMM { get; set; }
		[NinjaScriptProperty]
		[Range(0, int.MaxValue)]
		[Display(Name = "Fin NY HHMM", Order = 2, GroupName = "Parametros")]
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
		private RccKillzones[] cacheRccKillzones;
		public RccKillzones RccKillzones(int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return RccKillzones(Input, startHHMM, endHHMM, mostrarGuia);
		}

		public RccKillzones RccKillzones(ISeries<double> input, int startHHMM, int endHHMM, bool mostrarGuia)
		{
			if (cacheRccKillzones != null)
				for (int idx = 0; idx < cacheRccKillzones.Length; idx++)
					if (cacheRccKillzones[idx] != null && cacheRccKillzones[idx].StartHHMM == startHHMM && cacheRccKillzones[idx].EndHHMM == endHHMM && cacheRccKillzones[idx].MostrarGuia == mostrarGuia && cacheRccKillzones[idx].EqualsInput(input))
						return cacheRccKillzones[idx];
			return CacheIndicator<RccKillzones>(new RccKillzones() { StartHHMM = startHHMM, EndHHMM = endHHMM, MostrarGuia = mostrarGuia }, input, ref cacheRccKillzones);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccKillzones RccKillzones(int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccKillzones(Input, startHHMM, endHHMM, mostrarGuia);
		}

		public Indicators.RccKillzones RccKillzones(ISeries<double> input, int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccKillzones(input, startHHMM, endHHMM, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccKillzones RccKillzones(int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccKillzones(Input, startHHMM, endHHMM, mostrarGuia);
		}

		public Indicators.RccKillzones RccKillzones(ISeries<double> input, int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccKillzones(input, startHHMM, endHHMM, mostrarGuia);
		}
	}
}
#endregion
