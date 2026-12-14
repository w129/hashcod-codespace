// RCC Ichimoku Completo para NinjaTrader 8.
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
	public class RccIchimokuCloud : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Ichimoku Completo";
				Description = "Tenkan-sen, Kijun-sen, Senkou Span A y B para estructura de tendencia multi-horizonte. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				TenkanPeriod = 9;
				KijunPeriod = 26;
				SenkouBPeriod = 52;
				AddPlot(Brushes.Crimson, "Tenkan");
				AddPlot(Brushes.RoyalBlue, "Kijun");
				AddPlot(Brushes.ForestGreen, "SpanA");
				AddPlot(Brushes.DarkOrange, "SpanB");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccIchimokuCloudGuia", "RCC Ichimoku Completo\nCampos: Tenkan=9 | Kijun=26 | Senkou B=52\nEsperado: Tenkan-sen, Kijun-sen, Senkou Span A y B para estructura de tendencia multi-horizonte.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < SenkouBPeriod) return;
			double t = (MAX(High, TenkanPeriod)[0] + MIN(Low, TenkanPeriod)[0]) * 0.5;
			double k = (MAX(High, KijunPeriod)[0] + MIN(Low, KijunPeriod)[0]) * 0.5;
			double sb = (MAX(High, SenkouBPeriod)[0] + MIN(Low, SenkouBPeriod)[0]) * 0.5;
			Values[0][0] = t;
			Values[1][0] = k;
			Values[2][0] = (t + k) * 0.5;
			Values[3][0] = sb;
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Tenkan", Order = 1, GroupName = "Parametros")]
		public int TenkanPeriod { get; set; }
		[NinjaScriptProperty]
		[Range(5, int.MaxValue)]
		[Display(Name = "Kijun", Order = 2, GroupName = "Parametros")]
		public int KijunPeriod { get; set; }
		[NinjaScriptProperty]
		[Range(10, int.MaxValue)]
		[Display(Name = "Senkou B", Order = 3, GroupName = "Parametros")]
		public int SenkouBPeriod { get; set; }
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
		private RccIchimokuCloud[] cacheRccIchimokuCloud;
		public RccIchimokuCloud RccIchimokuCloud(int tenkanPeriod, int kijunPeriod, int senkouBPeriod, bool mostrarGuia)
		{
			return RccIchimokuCloud(Input, tenkanPeriod, kijunPeriod, senkouBPeriod, mostrarGuia);
		}

		public RccIchimokuCloud RccIchimokuCloud(ISeries<double> input, int tenkanPeriod, int kijunPeriod, int senkouBPeriod, bool mostrarGuia)
		{
			if (cacheRccIchimokuCloud != null)
				for (int idx = 0; idx < cacheRccIchimokuCloud.Length; idx++)
					if (cacheRccIchimokuCloud[idx] != null && cacheRccIchimokuCloud[idx].TenkanPeriod == tenkanPeriod && cacheRccIchimokuCloud[idx].KijunPeriod == kijunPeriod && cacheRccIchimokuCloud[idx].SenkouBPeriod == senkouBPeriod && cacheRccIchimokuCloud[idx].MostrarGuia == mostrarGuia && cacheRccIchimokuCloud[idx].EqualsInput(input))
						return cacheRccIchimokuCloud[idx];
			return CacheIndicator<RccIchimokuCloud>(new RccIchimokuCloud() { TenkanPeriod = tenkanPeriod, KijunPeriod = kijunPeriod, SenkouBPeriod = senkouBPeriod, MostrarGuia = mostrarGuia }, input, ref cacheRccIchimokuCloud);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccIchimokuCloud RccIchimokuCloud(int tenkanPeriod, int kijunPeriod, int senkouBPeriod, bool mostrarGuia)
		{
			return indicator.RccIchimokuCloud(Input, tenkanPeriod, kijunPeriod, senkouBPeriod, mostrarGuia);
		}

		public Indicators.RccIchimokuCloud RccIchimokuCloud(ISeries<double> input, int tenkanPeriod, int kijunPeriod, int senkouBPeriod, bool mostrarGuia)
		{
			return indicator.RccIchimokuCloud(input, tenkanPeriod, kijunPeriod, senkouBPeriod, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccIchimokuCloud RccIchimokuCloud(int tenkanPeriod, int kijunPeriod, int senkouBPeriod, bool mostrarGuia)
		{
			return indicator.RccIchimokuCloud(Input, tenkanPeriod, kijunPeriod, senkouBPeriod, mostrarGuia);
		}

		public Indicators.RccIchimokuCloud RccIchimokuCloud(ISeries<double> input, int tenkanPeriod, int kijunPeriod, int senkouBPeriod, bool mostrarGuia)
		{
			return indicator.RccIchimokuCloud(input, tenkanPeriod, kijunPeriod, senkouBPeriod, mostrarGuia);
		}
	}
}
#endregion
