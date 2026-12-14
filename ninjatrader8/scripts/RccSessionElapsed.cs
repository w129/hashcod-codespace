// RCC Progreso Sesión % para NinjaTrader 8.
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
	public class RccSessionElapsed : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Progreso Sesión %";
				Description = "Muestra el avance porcentual de la sesión regular (09:30 a 16:00). No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				StartHHMM = 930;
				EndHHMM = 1600;
				AddPlot(Brushes.RoyalBlue, "Progreso%");
				AddLine(Brushes.Gray, 50, "50%");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccSessionElapsedGuia", "RCC Progreso Sesión %\nCampos: Inicio HHMM=930 | Fin HHMM=1600\nEsperado: Muestra el avance porcentual de la sesión regular (09:30 a 16:00).", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			int curMin = Time[0].Hour * 60 + Time[0].Minute;
			int startMin = (StartHHMM / 100) * 60 + (StartHHMM % 100);
			int endMin = (EndHHMM / 100) * 60 + (EndHHMM % 100);
			double span = Math.Max(1.0, endMin - startMin);
			double pct = Math.Min(100.0, Math.Max(0.0, ((curMin - startMin) / span) * 100.0));
			Values[0][0] = pct;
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
		private RccSessionElapsed[] cacheRccSessionElapsed;
		public RccSessionElapsed RccSessionElapsed(int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return RccSessionElapsed(Input, startHHMM, endHHMM, mostrarGuia);
		}

		public RccSessionElapsed RccSessionElapsed(ISeries<double> input, int startHHMM, int endHHMM, bool mostrarGuia)
		{
			if (cacheRccSessionElapsed != null)
				for (int idx = 0; idx < cacheRccSessionElapsed.Length; idx++)
					if (cacheRccSessionElapsed[idx] != null && cacheRccSessionElapsed[idx].StartHHMM == startHHMM && cacheRccSessionElapsed[idx].EndHHMM == endHHMM && cacheRccSessionElapsed[idx].MostrarGuia == mostrarGuia && cacheRccSessionElapsed[idx].EqualsInput(input))
						return cacheRccSessionElapsed[idx];
			return CacheIndicator<RccSessionElapsed>(new RccSessionElapsed() { StartHHMM = startHHMM, EndHHMM = endHHMM, MostrarGuia = mostrarGuia }, input, ref cacheRccSessionElapsed);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccSessionElapsed RccSessionElapsed(int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccSessionElapsed(Input, startHHMM, endHHMM, mostrarGuia);
		}

		public Indicators.RccSessionElapsed RccSessionElapsed(ISeries<double> input, int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccSessionElapsed(input, startHHMM, endHHMM, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccSessionElapsed RccSessionElapsed(int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccSessionElapsed(Input, startHHMM, endHHMM, mostrarGuia);
		}

		public Indicators.RccSessionElapsed RccSessionElapsed(ISeries<double> input, int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccSessionElapsed(input, startHHMM, endHHMM, mostrarGuia);
		}
	}
}
#endregion
