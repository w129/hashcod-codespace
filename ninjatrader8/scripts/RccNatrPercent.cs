// RCC NATR Porcentual para NinjaTrader 8.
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
	public class RccNatrPercent : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC NATR Porcentual";
				Description = "ATR normalizado como porcentaje del precio de cierre para comparar mercados. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 14;
				AddPlot(Brushes.DeepSkyBlue, "NATR%");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccNatrPercentGuia", "RCC NATR Porcentual\nCampos: Periodo ATR=14\nEsperado: ATR normalizado como porcentaje del precio de cierre para comparar mercados.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period || Math.Abs(Close[0]) < 1e-9) return;
			Values[0][0] = (ATR(Period)[0] / Close[0]) * 100.0;
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo ATR", Order = 1, GroupName = "Parametros")]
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
		private RccNatrPercent[] cacheRccNatrPercent;
		public RccNatrPercent RccNatrPercent(int period, bool mostrarGuia)
		{
			return RccNatrPercent(Input, period, mostrarGuia);
		}

		public RccNatrPercent RccNatrPercent(ISeries<double> input, int period, bool mostrarGuia)
		{
			if (cacheRccNatrPercent != null)
				for (int idx = 0; idx < cacheRccNatrPercent.Length; idx++)
					if (cacheRccNatrPercent[idx] != null && cacheRccNatrPercent[idx].Period == period && cacheRccNatrPercent[idx].MostrarGuia == mostrarGuia && cacheRccNatrPercent[idx].EqualsInput(input))
						return cacheRccNatrPercent[idx];
			return CacheIndicator<RccNatrPercent>(new RccNatrPercent() { Period = period, MostrarGuia = mostrarGuia }, input, ref cacheRccNatrPercent);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccNatrPercent RccNatrPercent(int period, bool mostrarGuia)
		{
			return indicator.RccNatrPercent(Input, period, mostrarGuia);
		}

		public Indicators.RccNatrPercent RccNatrPercent(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccNatrPercent(input, period, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccNatrPercent RccNatrPercent(int period, bool mostrarGuia)
		{
			return indicator.RccNatrPercent(Input, period, mostrarGuia);
		}

		public Indicators.RccNatrPercent RccNatrPercent(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccNatrPercent(input, period, mostrarGuia);
		}
	}
}
#endregion
