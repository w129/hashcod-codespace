// RCC Ulcer Index para NinjaTrader 8.
// Categoria: Volatilidad | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccUlcerIndex : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Ulcer Index";
				Description = "Mide la profundidad y duración de retrocesos recientes respecto al máximo de N barras. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 14;
				AddPlot(Brushes.Crimson, "UlcerIndex");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccUlcerIndexGuia", "RCC Ulcer Index\nCampos: Periodo Ulcer=14\nEsperado: Mide la profundidad y duración de retrocesos recientes respecto al máximo de N barras.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			double sumSq = 0.0;
			for (int i = 0; i < Period; i++)
			{
				double maxC = Close[i];
				for (int j = i; j < Period; j++) if (Close[j] > maxC) maxC = Close[j];
				double dd = maxC > 1e-9 ? ((Close[i] - maxC) / maxC) * 100.0 : 0.0;
				sumSq += dd * dd;
			}
			Values[0][0] = Math.Sqrt(sumSq / Period);
		}

		[NinjaScriptProperty]
		[Range(3, int.MaxValue)]
		[Display(Name = "Periodo Ulcer", Order = 1, GroupName = "Parametros")]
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
		private RccUlcerIndex[] cacheRccUlcerIndex;
		public RccUlcerIndex RccUlcerIndex(int period, bool mostrarGuia)
		{
			return RccUlcerIndex(Input, period, mostrarGuia);
		}

		public RccUlcerIndex RccUlcerIndex(ISeries<double> input, int period, bool mostrarGuia)
		{
			if (cacheRccUlcerIndex != null)
				for (int idx = 0; idx < cacheRccUlcerIndex.Length; idx++)
					if (cacheRccUlcerIndex[idx] != null && cacheRccUlcerIndex[idx].Period == period && cacheRccUlcerIndex[idx].MostrarGuia == mostrarGuia && cacheRccUlcerIndex[idx].EqualsInput(input))
						return cacheRccUlcerIndex[idx];
			return CacheIndicator<RccUlcerIndex>(new RccUlcerIndex() { Period = period, MostrarGuia = mostrarGuia }, input, ref cacheRccUlcerIndex);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccUlcerIndex RccUlcerIndex(int period, bool mostrarGuia)
		{
			return indicator.RccUlcerIndex(Input, period, mostrarGuia);
		}

		public Indicators.RccUlcerIndex RccUlcerIndex(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccUlcerIndex(input, period, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccUlcerIndex RccUlcerIndex(int period, bool mostrarGuia)
		{
			return indicator.RccUlcerIndex(Input, period, mostrarGuia);
		}

		public Indicators.RccUlcerIndex RccUlcerIndex(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccUlcerIndex(input, period, mostrarGuia);
		}
	}
}
#endregion
