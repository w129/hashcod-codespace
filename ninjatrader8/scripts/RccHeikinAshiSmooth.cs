// RCC Heikin-Ashi Suavizado para NinjaTrader 8.
// Categoria: Velas | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccHeikinAshiSmooth : Indicator
	{
		private Series<double> haOpen;
		private Series<double> haClose;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Heikin-Ashi Suavizado";
				Description = "Cierre y apertura Heikin-Ashi suavizados con EMA para visualizar tendencias sin ruido. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 6;
				AddPlot(Brushes.ForestGreen, "HA Close");
				AddPlot(Brushes.Crimson, "HA Open");
				MostrarGuia = true;
			}
			else if (State == State.DataLoaded)
			{
				haOpen = new Series<double>(this);
				haClose = new Series<double>(this);
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccHeikinAshiSmoothGuia", "RCC Heikin-Ashi Suavizado\nCampos: Suavizado EMA=6\nEsperado: Cierre y apertura Heikin-Ashi suavizados con EMA para visualizar tendencias sin ruido.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			haClose[0] = (Open[0] + High[0] + Low[0] + Close[0]) * 0.25;
			haOpen[0] = CurrentBar == 0 ? (Open[0] + Close[0]) * 0.5 : (haOpen[1] + haClose[1]) * 0.5;
			if (CurrentBar < Period) return;
			Values[0][0] = EMA(haClose, Period)[0];
			Values[1][0] = EMA(haOpen, Period)[0];
		}

		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Suavizado EMA", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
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
		private RccHeikinAshiSmooth[] cacheRccHeikinAshiSmooth;
		public RccHeikinAshiSmooth RccHeikinAshiSmooth(int period, bool mostrarGuia)
		{
			return RccHeikinAshiSmooth(Input, period, mostrarGuia);
		}

		public RccHeikinAshiSmooth RccHeikinAshiSmooth(ISeries<double> input, int period, bool mostrarGuia)
		{
			if (cacheRccHeikinAshiSmooth != null)
				for (int idx = 0; idx < cacheRccHeikinAshiSmooth.Length; idx++)
					if (cacheRccHeikinAshiSmooth[idx] != null && cacheRccHeikinAshiSmooth[idx].Period == period && cacheRccHeikinAshiSmooth[idx].MostrarGuia == mostrarGuia && cacheRccHeikinAshiSmooth[idx].EqualsInput(input))
						return cacheRccHeikinAshiSmooth[idx];
			return CacheIndicator<RccHeikinAshiSmooth>(new RccHeikinAshiSmooth() { Period = period, MostrarGuia = mostrarGuia }, input, ref cacheRccHeikinAshiSmooth);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccHeikinAshiSmooth RccHeikinAshiSmooth(int period, bool mostrarGuia)
		{
			return indicator.RccHeikinAshiSmooth(Input, period, mostrarGuia);
		}

		public Indicators.RccHeikinAshiSmooth RccHeikinAshiSmooth(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccHeikinAshiSmooth(input, period, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccHeikinAshiSmooth RccHeikinAshiSmooth(int period, bool mostrarGuia)
		{
			return indicator.RccHeikinAshiSmooth(Input, period, mostrarGuia);
		}

		public Indicators.RccHeikinAshiSmooth RccHeikinAshiSmooth(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccHeikinAshiSmooth(input, period, mostrarGuia);
		}
	}
}
#endregion
