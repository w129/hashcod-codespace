// RCC Nube WMA para NinjaTrader 8.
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
	public class RccWmaCloud : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Nube WMA";
				Description = "Par de medias ponderadas (10 y 30) para detectar cambios de sesgo intradía. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				FastPeriod = 10;
				SlowPeriod = 30;
				AddPlot(Brushes.DodgerBlue, "WMA Rapida");
				AddPlot(Brushes.LightSlateGray, "WMA Lenta");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccWmaCloudGuia", "RCC Nube WMA\nCampos: WMA rapida=10 | WMA lenta=30\nEsperado: Par de medias ponderadas (10 y 30) para detectar cambios de sesgo intradía.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < SlowPeriod) return;
			Values[0][0] = WMA(FastPeriod)[0];
			Values[1][0] = WMA(SlowPeriod)[0];
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "WMA rapida", Order = 1, GroupName = "Parametros")]
		public int FastPeriod { get; set; }
		[NinjaScriptProperty]
		[Range(3, int.MaxValue)]
		[Display(Name = "WMA lenta", Order = 2, GroupName = "Parametros")]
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
		private RccWmaCloud[] cacheRccWmaCloud;
		public RccWmaCloud RccWmaCloud(int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return RccWmaCloud(Input, fastPeriod, slowPeriod, mostrarGuia);
		}

		public RccWmaCloud RccWmaCloud(ISeries<double> input, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			if (cacheRccWmaCloud != null)
				for (int idx = 0; idx < cacheRccWmaCloud.Length; idx++)
					if (cacheRccWmaCloud[idx] != null && cacheRccWmaCloud[idx].FastPeriod == fastPeriod && cacheRccWmaCloud[idx].SlowPeriod == slowPeriod && cacheRccWmaCloud[idx].MostrarGuia == mostrarGuia && cacheRccWmaCloud[idx].EqualsInput(input))
						return cacheRccWmaCloud[idx];
			return CacheIndicator<RccWmaCloud>(new RccWmaCloud() { FastPeriod = fastPeriod, SlowPeriod = slowPeriod, MostrarGuia = mostrarGuia }, input, ref cacheRccWmaCloud);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccWmaCloud RccWmaCloud(int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccWmaCloud(Input, fastPeriod, slowPeriod, mostrarGuia);
		}

		public Indicators.RccWmaCloud RccWmaCloud(ISeries<double> input, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccWmaCloud(input, fastPeriod, slowPeriod, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccWmaCloud RccWmaCloud(int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccWmaCloud(Input, fastPeriod, slowPeriod, mostrarGuia);
		}

		public Indicators.RccWmaCloud RccWmaCloud(ISeries<double> input, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccWmaCloud(input, fastPeriod, slowPeriod, mostrarGuia);
		}
	}
}
#endregion
