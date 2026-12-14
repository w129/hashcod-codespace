// RCC Cinta Triple EMA para NinjaTrader 8.
// Categoria: Tendencia | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccEmaRibbon : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Cinta Triple EMA";
				Description = "Tres medias exponenciales (8, 21 y 55) para leer alineación de tendencia y retrocesos dinámicos. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				FastPeriod = 8;
				MidPeriod = 21;
				SlowPeriod = 55;
				AddPlot(Brushes.RoyalBlue, "EMA Rapida");
				AddPlot(Brushes.DarkOrange, "EMA Media");
				AddPlot(Brushes.DimGray, "EMA Lenta");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccEmaRibbonGuia", "RCC Cinta Triple EMA\nCampos: EMA rapida=8 | EMA media=21 | EMA lenta=55\nEsperado: Tres medias exponenciales (8, 21 y 55) para leer alineación de tendencia y retrocesos dinámicos.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < SlowPeriod) return;
			Values[0][0] = EMA(FastPeriod)[0];
			Values[1][0] = EMA(MidPeriod)[0];
			Values[2][0] = EMA(SlowPeriod)[0];
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "EMA rapida", Order = 1, GroupName = "Parametros")]
		public int FastPeriod { get; set; }
		[NinjaScriptProperty]
		[Range(3, int.MaxValue)]
		[Display(Name = "EMA media", Order = 2, GroupName = "Parametros")]
		public int MidPeriod { get; set; }
		[NinjaScriptProperty]
		[Range(5, int.MaxValue)]
		[Display(Name = "EMA lenta", Order = 3, GroupName = "Parametros")]
		public int SlowPeriod { get; set; }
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
		private RccEmaRibbon[] cacheRccEmaRibbon;
		public RccEmaRibbon RccEmaRibbon(int fastPeriod, int midPeriod, int slowPeriod, bool mostrarGuia)
		{
			return RccEmaRibbon(Input, fastPeriod, midPeriod, slowPeriod, mostrarGuia);
		}

		public RccEmaRibbon RccEmaRibbon(ISeries<double> input, int fastPeriod, int midPeriod, int slowPeriod, bool mostrarGuia)
		{
			if (cacheRccEmaRibbon != null)
				for (int idx = 0; idx < cacheRccEmaRibbon.Length; idx++)
					if (cacheRccEmaRibbon[idx] != null && cacheRccEmaRibbon[idx].FastPeriod == fastPeriod && cacheRccEmaRibbon[idx].MidPeriod == midPeriod && cacheRccEmaRibbon[idx].SlowPeriod == slowPeriod && cacheRccEmaRibbon[idx].MostrarGuia == mostrarGuia && cacheRccEmaRibbon[idx].EqualsInput(input))
						return cacheRccEmaRibbon[idx];
			return CacheIndicator<RccEmaRibbon>(new RccEmaRibbon() { FastPeriod = fastPeriod, MidPeriod = midPeriod, SlowPeriod = slowPeriod, MostrarGuia = mostrarGuia }, input, ref cacheRccEmaRibbon);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccEmaRibbon RccEmaRibbon(int fastPeriod, int midPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccEmaRibbon(Input, fastPeriod, midPeriod, slowPeriod, mostrarGuia);
		}

		public Indicators.RccEmaRibbon RccEmaRibbon(ISeries<double> input, int fastPeriod, int midPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccEmaRibbon(input, fastPeriod, midPeriod, slowPeriod, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccEmaRibbon RccEmaRibbon(int fastPeriod, int midPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccEmaRibbon(Input, fastPeriod, midPeriod, slowPeriod, mostrarGuia);
		}

		public Indicators.RccEmaRibbon RccEmaRibbon(ISeries<double> input, int fastPeriod, int midPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccEmaRibbon(input, fastPeriod, midPeriod, slowPeriod, mostrarGuia);
		}
	}
}
#endregion
