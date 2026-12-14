// RCC Etiqueta de Sesión para NinjaTrader 8.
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
	public class RccSessionClock : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Etiqueta de Sesión";
				Description = "Identifica en pantalla si la barra actual corresponde a Asia, Londres o Nueva York. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccSessionClockGuia", "RCC Etiqueta de Sesión\nCampos: Sin parametros obligatorios (MostrarGuia=true)\nEsperado: Identifica en pantalla si la barra actual corresponde a Asia, Londres o Nueva York.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			int h = Time[0].Hour;
			string ses = (h >= 8 && h < 16) ? "NUEVA YORK" : ((h >= 3 && h < 8) ? "LONDRES" : "ASIA / GLOBEX");
			Draw.TextFixed(this, "RccSessionClock", "Sesion activa: " + ses, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.Black, Brushes.White, 96);
		}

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
		private RccSessionClock[] cacheRccSessionClock;
		public RccSessionClock RccSessionClock(bool mostrarGuia)
		{
			return RccSessionClock(Input, mostrarGuia);
		}

		public RccSessionClock RccSessionClock(ISeries<double> input, bool mostrarGuia)
		{
			if (cacheRccSessionClock != null)
				for (int idx = 0; idx < cacheRccSessionClock.Length; idx++)
					if (cacheRccSessionClock[idx] != null && cacheRccSessionClock[idx].MostrarGuia == mostrarGuia && cacheRccSessionClock[idx].EqualsInput(input))
						return cacheRccSessionClock[idx];
			return CacheIndicator<RccSessionClock>(new RccSessionClock() { MostrarGuia = mostrarGuia }, input, ref cacheRccSessionClock);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccSessionClock RccSessionClock(bool mostrarGuia)
		{
			return indicator.RccSessionClock(Input, mostrarGuia);
		}

		public Indicators.RccSessionClock RccSessionClock(ISeries<double> input, bool mostrarGuia)
		{
			return indicator.RccSessionClock(input, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccSessionClock RccSessionClock(bool mostrarGuia)
		{
			return indicator.RccSessionClock(Input, mostrarGuia);
		}

		public Indicators.RccSessionClock RccSessionClock(ISeries<double> input, bool mostrarGuia)
		{
			return indicator.RccSessionClock(input, mostrarGuia);
		}
	}
}
#endregion
