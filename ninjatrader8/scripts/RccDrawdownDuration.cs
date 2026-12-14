// RCC Duración sin Máximo para NinjaTrader 8.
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
	public class RccDrawdownDuration : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Duración sin Máximo";
				Description = "Cuenta barras transcurridas desde el último máximo de N barras para medir estancamiento. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 50;
				Multiplier = 1;
				AddPlot(Brushes.DarkOrange, "BarsSinceHigh");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccDrawdownDurationGuia", "RCC Duración sin Máximo\nCampos: Periodo=50 | Multiplicador / Umbral=1\nEsperado: Cuenta barras transcurridas desde el último máximo de N barras para medir estancamiento.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			int idx = 0; double best = High[0];
			for (int i = 1; i < Period; i++) if (High[i] > best) { best = High[i]; idx = i; }
			Values[0][0] = idx;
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
		private RccDrawdownDuration[] cacheRccDrawdownDuration;
		public RccDrawdownDuration RccDrawdownDuration(int period, double multiplier, bool mostrarGuia)
		{
			return RccDrawdownDuration(Input, period, multiplier, mostrarGuia);
		}

		public RccDrawdownDuration RccDrawdownDuration(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccDrawdownDuration != null)
				for (int idx = 0; idx < cacheRccDrawdownDuration.Length; idx++)
					if (cacheRccDrawdownDuration[idx] != null && cacheRccDrawdownDuration[idx].Period == period && Math.Abs(cacheRccDrawdownDuration[idx].Multiplier - multiplier) < 1e-9 && cacheRccDrawdownDuration[idx].MostrarGuia == mostrarGuia && cacheRccDrawdownDuration[idx].EqualsInput(input))
						return cacheRccDrawdownDuration[idx];
			return CacheIndicator<RccDrawdownDuration>(new RccDrawdownDuration() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccDrawdownDuration);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccDrawdownDuration RccDrawdownDuration(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccDrawdownDuration(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccDrawdownDuration RccDrawdownDuration(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccDrawdownDuration(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccDrawdownDuration RccDrawdownDuration(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccDrawdownDuration(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccDrawdownDuration RccDrawdownDuration(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccDrawdownDuration(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion
