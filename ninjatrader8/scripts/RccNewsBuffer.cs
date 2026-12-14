// RCC Ventana Noticias 08:30 para NinjaTrader 8.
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
	public class RccNewsBuffer : Indicator
	{
		private SolidColorBrush zoneBrush;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Ventana Noticias 08:30";
				Description = "Resalta la franja crítica de publicación de datos macro (08:25–08:40). No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				StartHHMM = 825;
				EndHHMM = 840;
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
				Draw.TextFixed(this, "RccNewsBufferGuia", "RCC Ventana Noticias 08:30\nCampos: Inicio HHMM=825 | Fin HHMM=840\nEsperado: Resalta la franja crítica de publicación de datos macro (08:25–08:40).", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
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
		private RccNewsBuffer[] cacheRccNewsBuffer;
		public RccNewsBuffer RccNewsBuffer(int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return RccNewsBuffer(Input, startHHMM, endHHMM, mostrarGuia);
		}

		public RccNewsBuffer RccNewsBuffer(ISeries<double> input, int startHHMM, int endHHMM, bool mostrarGuia)
		{
			if (cacheRccNewsBuffer != null)
				for (int idx = 0; idx < cacheRccNewsBuffer.Length; idx++)
					if (cacheRccNewsBuffer[idx] != null && cacheRccNewsBuffer[idx].StartHHMM == startHHMM && cacheRccNewsBuffer[idx].EndHHMM == endHHMM && cacheRccNewsBuffer[idx].MostrarGuia == mostrarGuia && cacheRccNewsBuffer[idx].EqualsInput(input))
						return cacheRccNewsBuffer[idx];
			return CacheIndicator<RccNewsBuffer>(new RccNewsBuffer() { StartHHMM = startHHMM, EndHHMM = endHHMM, MostrarGuia = mostrarGuia }, input, ref cacheRccNewsBuffer);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccNewsBuffer RccNewsBuffer(int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccNewsBuffer(Input, startHHMM, endHHMM, mostrarGuia);
		}

		public Indicators.RccNewsBuffer RccNewsBuffer(ISeries<double> input, int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccNewsBuffer(input, startHHMM, endHHMM, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccNewsBuffer RccNewsBuffer(int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccNewsBuffer(Input, startHHMM, endHHMM, mostrarGuia);
		}

		public Indicators.RccNewsBuffer RccNewsBuffer(ISeries<double> input, int startHHMM, int endHHMM, bool mostrarGuia)
		{
			return indicator.RccNewsBuffer(input, startHHMM, endHHMM, mostrarGuia);
		}
	}
}
#endregion
