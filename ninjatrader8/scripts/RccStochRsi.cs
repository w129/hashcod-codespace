// RCC Estocástico RSI para NinjaTrader 8.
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
	public class RccStochRsi : Indicator
	{
		private Series<double> rawK;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Estocástico RSI";
				Description = "Aplica fórmula estocástica sobre el RSI para detectar giros tempranos en retrocesos. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				RsiPeriod = 14;
				StochPeriod = 14;
				SmoothK = 3;
				AddPlot(Brushes.RoyalBlue, "StochRSI K");
				AddPlot(Brushes.DarkOrange, "StochRSI D");
				AddLine(Brushes.Crimson, 80, "80");
				AddLine(Brushes.ForestGreen, 20, "20");
				MostrarGuia = true;
			}
			else if (State == State.DataLoaded)
			{
				rawK = new Series<double>(this);
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccStochRsiGuia", "RCC Estocástico RSI\nCampos: Periodo RSI=14 | Periodo Estocastico=14 | Suavizado K=3\nEsperado: Aplica fórmula estocástica sobre el RSI para detectar giros tempranos en retrocesos.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < RsiPeriod + StochPeriod) return;
			var rsi = RSI(RsiPeriod, 1);
			double hi = MAX(rsi, StochPeriod)[0];
			double lo = MIN(rsi, StochPeriod)[0];
			double denom = hi - lo;
			rawK[0] = denom > 1e-9 ? ((rsi[0] - lo) / denom) * 100.0 : 50.0;
			double k = SMA(rawK, SmoothK)[0];
			Values[0][0] = k;
			Values[1][0] = SMA(Values[0], 3)[0];
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo RSI", Order = 1, GroupName = "Parametros")]
		public int RsiPeriod { get; set; }
		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo Estocastico", Order = 2, GroupName = "Parametros")]
		public int StochPeriod { get; set; }
		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Suavizado K", Order = 3, GroupName = "Parametros")]
		public int SmoothK { get; set; }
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
		private RccStochRsi[] cacheRccStochRsi;
		public RccStochRsi RccStochRsi(int rsiPeriod, int stochPeriod, int smoothK, bool mostrarGuia)
		{
			return RccStochRsi(Input, rsiPeriod, stochPeriod, smoothK, mostrarGuia);
		}

		public RccStochRsi RccStochRsi(ISeries<double> input, int rsiPeriod, int stochPeriod, int smoothK, bool mostrarGuia)
		{
			if (cacheRccStochRsi != null)
				for (int idx = 0; idx < cacheRccStochRsi.Length; idx++)
					if (cacheRccStochRsi[idx] != null && cacheRccStochRsi[idx].RsiPeriod == rsiPeriod && cacheRccStochRsi[idx].StochPeriod == stochPeriod && cacheRccStochRsi[idx].SmoothK == smoothK && cacheRccStochRsi[idx].MostrarGuia == mostrarGuia && cacheRccStochRsi[idx].EqualsInput(input))
						return cacheRccStochRsi[idx];
			return CacheIndicator<RccStochRsi>(new RccStochRsi() { RsiPeriod = rsiPeriod, StochPeriod = stochPeriod, SmoothK = smoothK, MostrarGuia = mostrarGuia }, input, ref cacheRccStochRsi);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccStochRsi RccStochRsi(int rsiPeriod, int stochPeriod, int smoothK, bool mostrarGuia)
		{
			return indicator.RccStochRsi(Input, rsiPeriod, stochPeriod, smoothK, mostrarGuia);
		}

		public Indicators.RccStochRsi RccStochRsi(ISeries<double> input, int rsiPeriod, int stochPeriod, int smoothK, bool mostrarGuia)
		{
			return indicator.RccStochRsi(input, rsiPeriod, stochPeriod, smoothK, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccStochRsi RccStochRsi(int rsiPeriod, int stochPeriod, int smoothK, bool mostrarGuia)
		{
			return indicator.RccStochRsi(Input, rsiPeriod, stochPeriod, smoothK, mostrarGuia);
		}

		public Indicators.RccStochRsi RccStochRsi(ISeries<double> input, int rsiPeriod, int stochPeriod, int smoothK, bool mostrarGuia)
		{
			return indicator.RccStochRsi(input, rsiPeriod, stochPeriod, smoothK, mostrarGuia);
		}
	}
}
#endregion
