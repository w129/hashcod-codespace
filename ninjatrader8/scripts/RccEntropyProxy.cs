// RCC Entropía Direccional para NinjaTrader 8.
// Categoria: Estadística | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccEntropyProxy : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Entropía Direccional";
				Description = "Mide el porcentaje de cambios de signo barra a barra para detectar mercados erráticos. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				Multiplier = 0.5;
				AddPlot(Brushes.DeepSkyBlue, "SignEntropy");
				AddLine(Brushes.Gray, 0.5, "0.5");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccEntropyProxyGuia", "RCC Entropía Direccional\nCampos: Periodo=20 | Multiplicador / Umbral=0.5\nEsperado: Mide el porcentaje de cambios de signo barra a barra para detectar mercados erráticos.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period + 2) return;
			int flips = 0;
			for (int i = 0; i < Period; i++) if ((Close[i] - Close[i + 1]) * (Close[i + 1] - Close[i + 2]) < 0) flips++;
			Values[0][0] = flips / (double)Period;
		}

		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Periodo", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(0, double.MaxValue)]
		[Display(Name = "Multiplicador / Umbral", Order = 2, GroupName = "Parametros")]
		public double Multiplier { get; set; }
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
		private RccEntropyProxy[] cacheRccEntropyProxy;
		public RccEntropyProxy RccEntropyProxy(int period, double multiplier, bool mostrarGuia)
		{
			return RccEntropyProxy(Input, period, multiplier, mostrarGuia);
		}

		public RccEntropyProxy RccEntropyProxy(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccEntropyProxy != null)
				for (int idx = 0; idx < cacheRccEntropyProxy.Length; idx++)
					if (cacheRccEntropyProxy[idx] != null && cacheRccEntropyProxy[idx].Period == period && Math.Abs(cacheRccEntropyProxy[idx].Multiplier - multiplier) < 1e-9 && cacheRccEntropyProxy[idx].MostrarGuia == mostrarGuia && cacheRccEntropyProxy[idx].EqualsInput(input))
						return cacheRccEntropyProxy[idx];
			return CacheIndicator<RccEntropyProxy>(new RccEntropyProxy() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccEntropyProxy);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccEntropyProxy RccEntropyProxy(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccEntropyProxy(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccEntropyProxy RccEntropyProxy(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccEntropyProxy(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccEntropyProxy RccEntropyProxy(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccEntropyProxy(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccEntropyProxy RccEntropyProxy(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccEntropyProxy(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
