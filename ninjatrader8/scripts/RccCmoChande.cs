// RCC Chande Momentum para NinjaTrader 8.
// Categoria: Momento | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccCmoChande : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Chande Momentum";
				Description = "Oscilador CMO de -100 a +100 comparando ganancias y pérdidas puras sin suavizado previo. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 14;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, "CMO");
				AddLine(Brushes.Crimson, 50, "+50");
				AddLine(Brushes.Gray, 0, "0");
				AddLine(Brushes.ForestGreen, -50, "-50");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccCmoChandeGuia", "RCC Chande Momentum\nCampos: Periodo CMO=14\nEsperado: Oscilador CMO de -100 a +100 comparando ganancias y pérdidas puras sin suavizado previo.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period + 1) return;
			double up = 0.0, dn = 0.0;
			for (int i = 0; i < Period; i++)
			{
				double d = Close[i] - Close[i + 1];
				if (d > 0) up += d; else dn += -d;
			}
			double sum = up + dn;
			Values[0][0] = sum > 1e-9 ? 100.0 * (up - dn) / sum : 0.0;
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo CMO", Order = 1, GroupName = "Parametros")]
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
		private RccCmoChande[] cacheRccCmoChande;
		public RccCmoChande RccCmoChande(int period, bool mostrarGuia)
		{
			return RccCmoChande(Input, period, mostrarGuia);
		}

		public RccCmoChande RccCmoChande(ISeries<double> input, int period, bool mostrarGuia)
		{
			if (cacheRccCmoChande != null)
				for (int idx = 0; idx < cacheRccCmoChande.Length; idx++)
					if (cacheRccCmoChande[idx] != null && cacheRccCmoChande[idx].Period == period && cacheRccCmoChande[idx].MostrarGuia == mostrarGuia && cacheRccCmoChande[idx].EqualsInput(input))
						return cacheRccCmoChande[idx];
			return CacheIndicator<RccCmoChande>(new RccCmoChande() { Period = period, MostrarGuia = mostrarGuia }, input, ref cacheRccCmoChande);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccCmoChande RccCmoChande(int period, bool mostrarGuia)
		{
			return indicator.RccCmoChande(Input, period, mostrarGuia);
		}

		public Indicators.RccCmoChande RccCmoChande(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccCmoChande(input, period, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccCmoChande RccCmoChande(int period, bool mostrarGuia)
		{
			return indicator.RccCmoChande(Input, period, mostrarGuia);
		}

		public Indicators.RccCmoChande RccCmoChande(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccCmoChande(input, period, mostrarGuia);
		}
	}
}
#endregion
