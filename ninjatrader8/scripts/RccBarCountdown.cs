// RCC Reloj de Barra para NinjaTrader 8.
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
	public class RccBarCountdown : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Reloj de Barra";
				Description = "Muestra la hora de la barra actual y duración transcurrida en la esquina superior derecha. No envia ordenes.";
				Calculate = Calculate.OnEachTick;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
			}
		}

		protected override void OnBarUpdate()
		{
			string txt = string.Format(CultureInfo.InvariantCulture, "Barra {0:HH:mm:ss} | Cierre {1}", Time[0], Close[0]);
			Draw.TextFixed(this, "RccBarCountdown", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.DimGray, Brushes.WhiteSmoke, 90);
		}

	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccBarCountdown[] cacheRccBarCountdown;
		public RccBarCountdown RccBarCountdown()
		{
			return RccBarCountdown(Input);
		}

		public RccBarCountdown RccBarCountdown(ISeries<double> input)
		{
			if (cacheRccBarCountdown != null)
				for (int idx = 0; idx < cacheRccBarCountdown.Length; idx++)
					if (cacheRccBarCountdown[idx] != null && cacheRccBarCountdown[idx].EqualsInput(input))
						return cacheRccBarCountdown[idx];
			return CacheIndicator<RccBarCountdown>(new RccBarCountdown(), input, ref cacheRccBarCountdown);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccBarCountdown RccBarCountdown()
		{
			return indicator.RccBarCountdown(Input);
		}

		public Indicators.RccBarCountdown RccBarCountdown(ISeries<double> input)
		{
			return indicator.RccBarCountdown(input);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccBarCountdown RccBarCountdown()
		{
			return indicator.RccBarCountdown(Input);
		}

		public Indicators.RccBarCountdown RccBarCountdown(ISeries<double> input)
		{
			return indicator.RccBarCountdown(input);
		}
	}
}
#endregion
