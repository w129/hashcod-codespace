// RCC Efficiency Ratio para NinjaTrader 8.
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
	public class RccEfficiencyRatio : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Efficiency Ratio";
				Description = "Ratio de eficiencia de Kaufman (0 a 1): desplazamiento neto dividido entre recorrido total. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 14;
				Multiplier = 0.35;
				AddPlot(Brushes.ForestGreen, "ER");
				AddLine(Brushes.Gray, 0.35, "Umbral");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccEfficiencyRatioGuia", "RCC Efficiency Ratio\nCampos: Periodo=14 | Multiplicador / Umbral=0.35\nEsperado: Ratio de eficiencia de Kaufman (0 a 1): desplazamiento neto dividido entre recorrido total.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period + 1) return;
			double net = Math.Abs(Close[0] - Close[Period]);
			double path = 0;
			for (int i = 0; i < Period; i++) path += Math.Abs(Close[i] - Close[i + 1]);
			Values[0][0] = path > 1e-9 ? net / path : 0.0;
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
		private RccEfficiencyRatio[] cacheRccEfficiencyRatio;
		public RccEfficiencyRatio RccEfficiencyRatio(int period, double multiplier, bool mostrarGuia)
		{
			return RccEfficiencyRatio(Input, period, multiplier, mostrarGuia);
		}

		public RccEfficiencyRatio RccEfficiencyRatio(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccEfficiencyRatio != null)
				for (int idx = 0; idx < cacheRccEfficiencyRatio.Length; idx++)
					if (cacheRccEfficiencyRatio[idx] != null && cacheRccEfficiencyRatio[idx].Period == period && Math.Abs(cacheRccEfficiencyRatio[idx].Multiplier - multiplier) < 1e-9 && cacheRccEfficiencyRatio[idx].MostrarGuia == mostrarGuia && cacheRccEfficiencyRatio[idx].EqualsInput(input))
						return cacheRccEfficiencyRatio[idx];
			return CacheIndicator<RccEfficiencyRatio>(new RccEfficiencyRatio() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccEfficiencyRatio);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccEfficiencyRatio RccEfficiencyRatio(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccEfficiencyRatio(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccEfficiencyRatio RccEfficiencyRatio(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccEfficiencyRatio(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccEfficiencyRatio RccEfficiencyRatio(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccEfficiencyRatio(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccEfficiencyRatio RccEfficiencyRatio(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccEfficiencyRatio(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
