// RCC ADX y DI+/DI- para NinjaTrader 8.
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
	public class RccAdxTrend : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC ADX y DI+/DI-";
				Description = "Fuerza direccional ADX con líneas DI+ y DI- y referencia de tendencia fuerte en 25. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 14;
				TrendLevel = 25;
				AddPlot(new Stroke(Brushes.Gold, 2), PlotStyle.Line, "ADX");
				AddPlot(Brushes.ForestGreen, "DI+");
				AddPlot(Brushes.Crimson, "DI-");
				AddLine(Brushes.Gray, 25, "Nivel Tendencia");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccAdxTrendGuia", "RCC ADX y DI+/DI-\nCampos: Periodo ADX=14 | Nivel tendencia=25\nEsperado: Fuerza direccional ADX con líneas DI+ y DI- y referencia de tendencia fuerte en 25.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period * 2) return;
			Values[0][0] = ADX(Period)[0];
			Values[1][0] = DM(Period).DiPlus[0];
			Values[2][0] = DM(Period).DiMinus[0];
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo ADX", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(5, int.MaxValue)]
		[Display(Name = "Nivel tendencia", Order = 2, GroupName = "Parametros")]
		public int TrendLevel { get; set; }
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
		private RccAdxTrend[] cacheRccAdxTrend;
		public RccAdxTrend RccAdxTrend(int period, int trendLevel, bool mostrarGuia)
		{
			return RccAdxTrend(Input, period, trendLevel, mostrarGuia);
		}

		public RccAdxTrend RccAdxTrend(ISeries<double> input, int period, int trendLevel, bool mostrarGuia)
		{
			if (cacheRccAdxTrend != null)
				for (int idx = 0; idx < cacheRccAdxTrend.Length; idx++)
					if (cacheRccAdxTrend[idx] != null && cacheRccAdxTrend[idx].Period == period && cacheRccAdxTrend[idx].TrendLevel == trendLevel && cacheRccAdxTrend[idx].MostrarGuia == mostrarGuia && cacheRccAdxTrend[idx].EqualsInput(input))
						return cacheRccAdxTrend[idx];
			return CacheIndicator<RccAdxTrend>(new RccAdxTrend() { Period = period, TrendLevel = trendLevel, MostrarGuia = mostrarGuia }, input, ref cacheRccAdxTrend);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccAdxTrend RccAdxTrend(int period, int trendLevel, bool mostrarGuia)
		{
			return indicator.RccAdxTrend(Input, period, trendLevel, mostrarGuia);
		}

		public Indicators.RccAdxTrend RccAdxTrend(ISeries<double> input, int period, int trendLevel, bool mostrarGuia)
		{
			return indicator.RccAdxTrend(input, period, trendLevel, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccAdxTrend RccAdxTrend(int period, int trendLevel, bool mostrarGuia)
		{
			return indicator.RccAdxTrend(Input, period, trendLevel, mostrarGuia);
		}

		public Indicators.RccAdxTrend RccAdxTrend(ISeries<double> input, int period, int trendLevel, bool mostrarGuia)
		{
			return indicator.RccAdxTrend(input, period, trendLevel, mostrarGuia);
		}
	}
}
#endregion
